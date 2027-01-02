from uuid import uuid4

from django.http import HttpResponse
from django.middleware.csrf import get_token
from rest_framework.permissions import AllowAny, BasePermission
from rest_framework.response import Response

from apps.accounts.permissions import manager_actor
from apps.qrcodes.services import svg_qr
from apps.reservations.api.serializers import EmptyQuerySerializer
from apps.reservations.api.views import validated
from core.actors import ActorContext
from core.public_api import PublicAPIError, PublicAPIView, PublicRateThrottle
from . import services
from .serializers import AccessSerializer, ManageSerializer, QRCommandSerializer, ReviewQuerySerializer, SubmissionSerializer


class AccessThrottle(PublicRateThrottle):
    scope = "reviews_access"


class SubmissionIPThrottle(PublicRateThrottle):
    scope = "reviews_create_ip"


class SubmissionSessionThrottle(PublicRateThrottle):
    scope = "reviews_create_session"

    def get_cache_key(self, request, view):
        return self.cache_format % {"scope": self.scope, "ident": services.session_fingerprint(request.session)}


class ReviewAPIView(PublicAPIView):
    def finalize_response(self, request, response, *args, **kwargs):
        response = super().finalize_response(request, response, *args, **kwargs)
        response["Referrer-Policy"] = "no-referrer"
        response["X-Robots-Tag"] = "noindex, nofollow, noarchive"
        if response.status_code == 429 and "Retry-After" not in response:
            response["Retry-After"] = str(services.MIN_FORM_SECONDS if response.data.get("error", {}).get("code") == "REVIEW_TOO_FAST" else services.COOLDOWN_SECONDS)
        return response


class SessionView(ReviewAPIView):
    permission_classes = (AllowAny,)
    throttle_classes = (AccessThrottle,)

    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        if services.SESSION_KEY not in request.session:
            request.session[services.SESSION_KEY] = str(uuid4())
        return Response({"csrf_token": get_token(request._request)})


class AccessView(ReviewAPIView):
    permission_classes = (AllowAny,)
    throttle_classes = (AccessThrottle,)
    http_method_names = ["post", "options"]

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        return Response(services.open_form(**validated(AccessSerializer, request.data), session=request.session), status=201)


class SubmissionView(ReviewAPIView):
    permission_classes = (AllowAny,)
    throttle_classes = (SubmissionIPThrottle, SubmissionSessionThrottle)
    http_method_names = ["post", "options"]

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        return Response(services.submit(request.session, **validated(SubmissionSerializer, request.data)), status=201)


class CanManageReviews(BasePermission):
    def has_permission(self, request, view):
        return bool(manager_actor(ActorContext(user=request.user), "reviews.manage_reviews"))


class ManagerReviewAPIView(ReviewAPIView):
    permission_classes = (CanManageReviews,)


class QRView(ManagerReviewAPIView):
    http_method_names = ["get", "post", "options"]

    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        row = services.current_qr(ActorContext(user=request.user))
        return Response({"qr": services.qr_data(row) if row else None})

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        row = services.change_qr(ActorContext(user=request.user), **validated(QRCommandSerializer, request.data))
        return Response({"qr": services.qr_data(row)}, status=201)


class RevokeQRView(ManagerReviewAPIView):
    http_method_names = ["post", "options"]

    def post(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        row = services.change_qr(ActorContext(user=request.user), **validated(QRCommandSerializer, request.data), revoke=True)
        return Response({"qr": services.qr_data(row)}, status=201)


class QRDownloadView(ManagerReviewAPIView):
    def get(self, request):
        validated(EmptyQuerySerializer, request.query_params)
        row = services.current_qr(ActorContext(user=request.user))
        if row is None or not row.active:
            raise PublicAPIError("NOT_FOUND", 404)
        response = HttpResponse(svg_qr(services.public_url(row)), content_type="image/svg+xml")
        response["Content-Disposition"] = 'attachment; filename="alfonso-comentarios-qr.svg"'
        response["Content-Security-Policy"] = "default-src 'none'; sandbox"
        return response


class ReviewListView(ManagerReviewAPIView):
    def get(self, request):
        return Response(services.list_reviews(ActorContext(user=request.user), **validated(ReviewQuerySerializer, request.query_params)))


class ManageReviewView(ManagerReviewAPIView):
    http_method_names = ["post", "options"]

    def post(self, request, review_id):
        validated(EmptyQuerySerializer, request.query_params)
        return Response(services.manage_review(ActorContext(user=request.user), review_id,
            **validated(ManageSerializer, request.data)), status=201)
