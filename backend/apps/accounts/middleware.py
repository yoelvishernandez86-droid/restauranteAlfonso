"""Sesión y CSRF administrativos aislados, incluso en la tablet institucional."""
from django.conf import settings
from django.contrib.sessions.middleware import SessionMiddleware


class IdentitySessionMiddleware(SessionMiddleware):
    def process_request(self, request):
        request.manager_access = request.path.startswith("/api/v1/manager/")
        if request.manager_access:
            cookies = request.COOKIES.copy()
            for name in (settings.SESSION_COOKIE_NAME, settings.CSRF_COOKIE_NAME):
                cookies.pop(name, None)
                if f"alfonso_manager_{name}" in request.COOKIES:
                    cookies[name] = request.COOKIES[f"alfonso_manager_{name}"]
            request.COOKIES = cookies
        super().process_request(request)

    def process_response(self, request, response):
        response = super().process_response(request, response)
        if getattr(request, "manager_access", False):
            for name in (settings.SESSION_COOKIE_NAME, settings.CSRF_COOKIE_NAME):
                if name in response.cookies:
                    morsel = response.cookies.pop(name)
                    target = f"alfonso_manager_{name}"
                    morsel.set(target, morsel.value, morsel.coded_value)
                    response.cookies[target] = morsel
        return response
