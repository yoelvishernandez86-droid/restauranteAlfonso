"""Comprobación técnica pública sin información de conexión o excepciones."""

from django.db import DatabaseError, InterfaceError, connection
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView


class HealthView(APIView):
    """Comprueba una consulta real a PostgreSQL sin consultar una sesión."""

    authentication_classes = ()
    permission_classes = (AllowAny,)
    http_method_names = ["get", "head", "options"]

    def get(self, request):
        database_available = False
        if connection.vendor == "postgresql":
            try:
                with connection.cursor() as cursor:
                    cursor.execute("SELECT 1")
                    database_available = cursor.fetchone() == (1,)
            except (DatabaseError, InterfaceError):
                # El cliente técnico no necesita host, usuario, SQL o traceback.
                database_available = False

        if database_available:
            response = Response({"status": "ok", "database": "ok"})
        else:
            response = Response(
                {"status": "unavailable", "database": "unavailable"},
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )
        response["Cache-Control"] = "no-store"
        return response
