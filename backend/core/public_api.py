"""Adaptadores HTTP compartidos de la API pública, sin reglas de asignación."""

import json
import logging
import re
from uuid import UUID, uuid4

from django.conf import settings
from django.contrib.auth import SESSION_KEY
from django.core.exceptions import PermissionDenied as DjangoPermissionDenied, SuspiciousOperation
from django.db import DatabaseError, IntegrityError, InterfaceError, transaction
from django.http import Http404
from django.middleware.csrf import rotate_token
from django.utils.decorators import method_decorator
from rest_framework import exceptions
from rest_framework.authentication import SessionAuthentication
from rest_framework.parsers import BaseParser
from rest_framework.response import Response
from rest_framework.throttling import SimpleRateThrottle
from rest_framework.views import APIView

from core.actors import ActorContext
from core.exceptions import ServiceError


logger = logging.getLogger(__name__)
GUEST_SESSION_KEY = "reservation_guest_id"
_BUSINESS_INPUTS = {"INVALID_INPUT", "INVALID_GUEST_COUNT", "INVALID_DATE", "INVALID_TIME", "INVALID_PREFERENCE",
                    "INVALID_SELECTION", "INVALID_CONTACT", "INVALID_IDEMPOTENCY_KEY",
                    "RESERVATION_INTERVAL_OUT_OF_RANGE"}
_CONFLICTS = {"SLOT_FULL", "INSUFFICIENT_CHAIRS", "REQUESTED_TABLE_UNAVAILABLE",
              "NO_AVAILABLE_TABLES", "INDOOR_EXCEPTION_NOT_ALLOWED", "NO_VALID_COMBINATION",
              "CONFIGURATION_CHANGED", "IDEMPOTENCY_KEY_REUSED", "RESERVATION_CHANGED",
              "INVALID_TRANSITION", "RESERVATION_NOT_STARTED"}
_CONFLICTS |= {"CUSTOMER_EDIT_TOO_LATE", "CUSTOMER_CANCEL_TOO_LATE"}
_CONFLICTS |= {"OCCUPANCY_CHANGED", "OCCUPANCY_TABLE_OCCUPIED", "OCCUPANCY_CONFLICT", "OCCUPANCY_ESTIMATE_REQUIRED"}
_BUSINESS_INPUTS |= {"REASON_REQUIRED"}
_MESSAGES = {
    "REVIEW_ACCESS_INVALID": "Este QR ya no está disponible. Pide al restaurante el código actual.",
    "REVIEW_FORM_INVALID": "El formulario ha caducado. Abre de nuevo el enlace del QR.",
    "REVIEW_TOO_FAST": "Espera unos segundos antes de enviar el comentario.",
    "REVIEW_COOLDOWN": "Ya hemos recibido tu comentario. Espera antes de enviar otro.",
    "REVIEW_CHANGED": "Otra sesión ha modificado este comentario. Actualiza la lista.",
    "REVIEW_QR_CHANGED": "El QR ha cambiado. Consulta el código actual antes de actuar.",
    "REVIEW_FORM_REUSED": "Este envío ya fue utilizado con otro contenido.",
    "OCCUPANCY_CHANGED": "Otra tablet ha modificado la ocupación. Actualiza el plano antes de actuar.",
    "OCCUPANCY_TABLE_OCCUPIED": "Una de las mesas ya está ocupada físicamente.",
    "OCCUPANCY_CONFLICT": "La estimación entra en conflicto con reservas. Revisa las alertas antes de confirmar un sobrepaso real.",
    "OCCUPANCY_ESTIMATE_REQUIRED": "Actualiza el final estimado o libera las mesas. La ocupación sigue activa.",
    "CONFIGURATION_CHANGED": "La configuración activa ha cambiado. Consulta la versión actual y prepara de nuevo los cambios.",
    "CONFIGURATION_INCOMPATIBLE": "La configuración entra en conflicto con reservas existentes o con la distribución de mesas.",
    "CONFIGURATION_ALREADY_ACTIVATED": "Esta versión ya fue activada. Prepara una nueva versión.",
    "TABLE_IDENTITY_CHANGED": "Los identificadores y números históricos de las mesas deben conservarse.",
    "TOKEN_INVALID": "El enlace ha caducado o ya se ha utilizado. Solicita uno nuevo.",
    "CUSTOMER_EDIT_TOO_LATE": "Para modificar una reserva debe faltar al menos una hora para el inicio original y el nuevo horario.",
    "CUSTOMER_CANCEL_TOO_LATE": "La reserva ya ha comenzado y no admite cancelación automática.",
    "REASON_REQUIRED": "Indica una justificación para la corrección.",
    "INVALID_INPUT": "Revisa los campos de la solicitud.",
    "CSRF_FAILED": "La comprobación CSRF ha fallado.",
    "SESSION_REQUIRED": "Inicializa la sesión consultando la configuración del restaurante.",
    "PERMISSION_DENIED": "La operación no está autorizada.",
    "RESTAURANT_NOT_INITIALIZED": "El restaurante todavía no está disponible para reservas.",
    "INFRASTRUCTURE_UNAVAILABLE": "El servicio no está disponible temporalmente.",
    "INTERNAL_ERROR": "No se pudo completar la solicitud.",
    "RATE_LIMITED": "Se ha superado el límite de solicitudes.",
    "METHOD_NOT_ALLOWED": "Método no permitido.",
    "NOT_FOUND": "Recurso no disponible.",
    "UNSUPPORTED_MEDIA_TYPE": "Utiliza Content-Type: application/json.",
    "NOT_ACCEPTABLE": "El formato de respuesta solicitado no está disponible.",
    "INVALID_CREDENTIALS": "No se pudo acceder con esas credenciales.",
    "RESERVATION_CHANGED": "Otra persona ha modificado la reserva. Consulta la agenda actualizada.",
    "INVALID_TRANSITION": "La operación no está disponible en el estado actual de la reserva.",
    "RESERVATION_NOT_STARTED": "La ausencia solo puede registrarse a partir del inicio de la reserva.",
}


class PublicAPIError(exceptions.APIException):
    def __init__(self, code, status_code=400, *, fields=None):
        self.public_code = code
        self.status_code = status_code
        self.fields = fields or {}
        super().__init__(code)


class PublicSessionAuthentication(SessionAuthentication):
    """DRF omite CSRF para invitados por defecto; aquí se exige para todos."""
    def authenticate(self, request):
        self.enforce_csrf(request)
        return super().authenticate(request)

    def enforce_csrf(self, request):
        try:
            super().enforce_csrf(request)
        except exceptions.PermissionDenied as error:
            raise PublicAPIError("CSRF_FAILED", 403) from error


def initialize_guest_session(request):
    """Un UUID aleatorio en la sesión Django; nunca se recibe desde el navegador."""
    if GUEST_SESSION_KEY not in request.session:
        request.session[GUEST_SESSION_KEY] = str(uuid4())
        # Si otra pestaña sustituye una sesión invitada perdida, una intención
        # antigua debe fallar con su CSRF original, antes de usar el ámbito nuevo.
        if not request.user.is_authenticated:
            rotate_token(request._request)


def public_actor(request):
    if request.user.is_authenticated:
        return ActorContext(user=request.user)
    # Una sesión autenticada que dejó de resolver su usuario no debe cambiar
    # silenciosamente de ámbito a invitado durante un reintento incierto.
    if SESSION_KEY in request.session:
        raise PublicAPIError("SESSION_REQUIRED", 403)
    try:
        session_id = UUID(request.session[GUEST_SESSION_KEY])
    except (KeyError, ValueError, TypeError, AttributeError) as error:
        raise PublicAPIError("SESSION_REQUIRED", 403) from error
    return ActorContext(session_id=session_id)


def idempotency_key(request):
    value = request.headers.get("Idempotency-Key", "")
    # Las cabeceras repetidas suelen llegar combinadas con comas por el servidor.
    # El proxy HTTP también debe rechazar duplicados antes de WSGI/ASGI.
    if re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,127}", value) is None:
        raise PublicAPIError("INVALID_IDEMPOTENCY_KEY", fields={
            "Idempotency-Key": [{"code": "invalid", "message": "Se requiere una única clave ASCII de 1 a 128 caracteres (letras, números, punto, guion, guion bajo o dos puntos)."}],
        })
    return value


class StrictJSONParser(BaseParser):
    media_type = "application/json"

    def parse(self, stream, media_type=None, parser_context=None):
        def object_pairs(pairs):
            result = {}
            for key, value in pairs:
                # Un surrogate en una clave desconocida tampoco debe alcanzar
                # el renderer de errores, que escribe UTF-8 estricto.
                key.encode("utf-8")
                if key in result:
                    raise ValueError("duplicate")
                result[key] = value
            return result

        def invalid_constant(value):
            raise ValueError("non-finite")

        raw = stream.read(settings.PUBLIC_API_MAX_BODY_BYTES + 1)
        if len(raw) > settings.PUBLIC_API_MAX_BODY_BYTES:
            raise PublicAPIError("INVALID_INPUT")
        try:
            return json.loads(raw.decode("utf-8"), object_pairs_hook=object_pairs, parse_constant=invalid_constant)
        except (ValueError, UnicodeError, RecursionError) as error:
            raise PublicAPIError("INVALID_INPUT") from error


class PublicRateThrottle(SimpleRateThrottle):
    """Límite aproximado DRF por dirección real del par, sin confiar en XFF."""
    scope = "public_read"

    def get_rate(self):
        return settings.PUBLIC_API_THROTTLE_RATES.get(self.scope)

    def get_cache_key(self, request, view):
        identity = request.META.get("REMOTE_ADDR", "unknown")
        return self.cache_format % {"scope": self.scope, "ident": identity}


class CreationIPThrottle(PublicRateThrottle):
    scope = "reservation_create_ip"


class CreationActorThrottle(PublicRateThrottle):
    scope = "reservation_create_actor"

    def get_cache_key(self, request, view):
        identity = (f"user:{request.user.pk}" if request.user.is_authenticated else
                    f"session:{request.session.get(GUEST_SESSION_KEY, '')}")
        return self.cache_format % {"scope": self.scope, "ident": identity}


def _field_errors(detail):
    if isinstance(detail, dict):
        return {key: _field_errors(value) for key, value in detail.items()}
    if isinstance(detail, (tuple, list)):
        return [_field_errors(value) for value in detail]
    return {"code": getattr(detail, "code", "invalid"), "message": str(detail)}


def public_exception_response(error):
    fields, headers = {}, {}
    if isinstance(error, PublicAPIError):
        code, status_code, fields = error.public_code, error.status_code, error.fields
    elif isinstance(error, ServiceError):
        code = error.code
        if code in _BUSINESS_INPUTS:
            status_code = 400
        elif code in _CONFLICTS:
            status_code = 409
        elif code == "RESTAURANT_NOT_INITIALIZED":
            status_code = 503
        else:
            code, status_code = "INTERNAL_ERROR", 500
    elif isinstance(error, exceptions.ValidationError):
        code, status_code, fields = "INVALID_INPUT", 400, _field_errors(error.detail)
        # Mantiene los códigos de formato del motor también en la frontera HTTP.
        codes = error.get_codes()
        for field in ("guest_count", "date", "time", "preference"):
            values = codes.get(field, []) if isinstance(codes, dict) else []
            if isinstance(values, list) and values and values[0] in _BUSINESS_INPUTS:
                code = values[0]
                break
    elif isinstance(error, SuspiciousOperation):
        code, status_code = "INVALID_INPUT", 400
    elif isinstance(error, exceptions.Throttled):
        code, status_code = "RATE_LIMITED", 429
        if error.wait is not None:
            headers["Retry-After"] = str(error.wait)
    elif isinstance(error, (DjangoPermissionDenied, exceptions.PermissionDenied, exceptions.NotAuthenticated)):
        code, status_code = "PERMISSION_DENIED", 403
    elif isinstance(error, (Http404, exceptions.NotFound)):
        code, status_code = "NOT_FOUND", 404
    elif isinstance(error, (DatabaseError, InterfaceError)) and not isinstance(error, IntegrityError):
        code, status_code = "INFRASTRUCTURE_UNAVAILABLE", 503
    elif isinstance(error, exceptions.APIException):
        status_code = error.status_code
        code = {400: "INVALID_INPUT", 405: "METHOD_NOT_ALLOWED", 406: "NOT_ACCEPTABLE",
                415: "UNSUPPORTED_MEDIA_TYPE"}.get(status_code, "INTERNAL_ERROR")
    else:
        code, status_code = "INTERNAL_ERROR", 500
    if status_code >= 500:
        # Ni mensajes de SQL, ni contacto, ni argumentos de la petición en logs.
        logger.error("Fallo de API pública: %s (%s)", code, type(error).__name__)
    message = _MESSAGES.get(code, "La selección no es válida." if status_code == 400 else "La reserva entra en conflicto con el estado actual. Revisa la disponibilidad.")
    return Response({"error": {"code": code, "message": message, "fields": fields}}, status=status_code, headers=headers)


@method_decorator(transaction.non_atomic_requests, name="dispatch")
class PublicAPIView(APIView):
    authentication_classes = (PublicSessionAuthentication,)
    # Hereda IsAuthenticated: cada ruta anónima debe declararlo explícitamente.
    parser_classes = (StrictJSONParser,)
    throttle_classes = (PublicRateThrottle,)
    http_method_names = ["get", "head", "options"]
    metadata_class = None

    def handle_exception(self, exc):
        response = public_exception_response(exc)
        response.exception = True
        return response

    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Cache-Control"] = "no-store"
        return response
