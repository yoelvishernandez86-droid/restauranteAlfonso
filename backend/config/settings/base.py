"""Ajustes comunes: PostgreSQL obligatorio y API restringida por defecto."""

import os

from config.env import (
    BASE_DIR,
    env_bool,
    env_list,
    load_environment,
    postgres_port,
    required_env,
)

load_environment()

SECRET_KEY = required_env("DJANGO_SECRET_KEY")
DEBUG = False
ALLOWED_HOSTS = env_list("DJANGO_ALLOWED_HOSTS")

INSTALLED_APPS = [
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "django.contrib.postgres",
    "rest_framework",
    "core.apps.CoreConfig",
    "apps.accounts.apps.AccountsConfig",
    "apps.tables.apps.TablesConfig",
    "apps.reservations.apps.ReservationsConfig",
    "apps.reviews.apps.ReviewsConfig",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "apps.accounts.middleware.IdentitySessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    },
]

# No se acepta un ENGINE externo ni hay alternativa SQLite.
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": required_env("POSTGRES_DB"),
        "USER": required_env("POSTGRES_USER"),
        "PASSWORD": required_env("POSTGRES_PASSWORD"),
        "HOST": required_env("POSTGRES_HOST"),
        "PORT": postgres_port(),
        "CONN_MAX_AGE": 0,
        "OPTIONS": {"connect_timeout": 5},
    },
}

AUTH_USER_MODEL = "accounts.User"
AUTHENTICATION_BACKENDS = ["apps.accounts.backends.EmailBackend", "django.contrib.auth.backends.ModelBackend"]
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {"NAME": "django.contrib.auth.password_validation.MinimumLengthValidator"},
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

REST_FRAMEWORK = {
    "DEFAULT_AUTHENTICATION_CLASSES": [
        "rest_framework.authentication.SessionAuthentication",
    ],
    "DEFAULT_PERMISSION_CLASSES": ["rest_framework.permissions.IsAuthenticated"],
    "DEFAULT_RENDERER_CLASSES": ["rest_framework.renderers.JSONRenderer"],
}

# El limitador DRF es aproximado. Varios procesos requieren una caché compartida
# y un límite adicional en el servidor/proxy de confianza (ver la guía de API).
CACHES = {"default": {
    "BACKEND": os.environ.get("PUBLIC_API_CACHE_BACKEND", "django.core.cache.backends.locmem.LocMemCache"),
    "LOCATION": os.environ.get("PUBLIC_API_CACHE_LOCATION", "alfonso-public-api"),
}}
PUBLIC_API_THROTTLE_RATES = {
    "public_read": os.environ.get("PUBLIC_API_READ_RATE", "120/min"),
    "reservation_create_ip": os.environ.get("PUBLIC_API_CREATE_IP_RATE", "20/min"),
    "reservation_create_actor": os.environ.get("PUBLIC_API_CREATE_ACTOR_RATE", "10/min"),
    "staff_login": os.environ.get("STAFF_LOGIN_RATE", "5/min"),
    "account_auth": os.environ.get("ACCOUNT_AUTH_RATE", "10/min"),
    "account_identity": os.environ.get("ACCOUNT_IDENTITY_RATE", "5/min"),
    "account_recovery": os.environ.get("ACCOUNT_RECOVERY_RATE", "5/hour"),
    "reviews_access": os.environ.get("REVIEWS_ACCESS_RATE", "30/min"),
    "reviews_create_ip": os.environ.get("REVIEWS_CREATE_IP_RATE", "60/hour"),
    "reviews_create_session": os.environ.get("REVIEWS_CREATE_SESSION_RATE", "3/hour"),
}
PUBLIC_API_MAX_BODY_BYTES = 16_384
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
CSRF_COOKIE_SAMESITE = "Lax"

LANGUAGE_CODE = "es-es"
TIME_ZONE = "Atlantic/Canary"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = "DENY"

PASSWORD_RESET_TIMEOUT = 3600
EMAIL_BACKEND = os.environ.get("DJANGO_EMAIL_BACKEND", "django.core.mail.backends.console.EmailBackend")
EMAIL_HOST = os.environ.get("EMAIL_HOST", "localhost")
EMAIL_PORT = int(os.environ.get("EMAIL_PORT", "587"))
EMAIL_HOST_USER = os.environ.get("EMAIL_HOST_USER", "")
EMAIL_HOST_PASSWORD = os.environ.get("EMAIL_HOST_PASSWORD", "")
EMAIL_USE_TLS = env_bool("EMAIL_USE_TLS", default=True)
EMAIL_TIMEOUT = 10
DEFAULT_FROM_EMAIL = os.environ.get("DEFAULT_FROM_EMAIL", "Restaurante Alfonso <noreply@localhost>")
ACCOUNT_FRONTEND_ORIGIN = os.environ.get("ACCOUNT_FRONTEND_ORIGIN", "http://localhost:5173").rstrip("/")
REVIEWS_FRONTEND_ORIGIN = os.environ.get("REVIEWS_FRONTEND_ORIGIN", ACCOUNT_FRONTEND_ORIGIN).rstrip("/")
MANAGER_SESSION_AGE = 900
