"""QR firmado, recepción idempotente y gestión privada bajo el bloqueo común."""

from datetime import timedelta
import math
from urllib.parse import quote, urlsplit
from uuid import UUID, uuid4

from django.conf import settings
from django.core import signing
from django.http import Http404
from django.utils import timezone
from django.utils.crypto import salted_hmac

from apps.accounts.permissions import manager_actor
from apps.tables.selectors import public_restaurant
from core.persistence import restaurant_transaction
from core.public_api import PublicAPIError
from .models import Review, ReviewQR, new_qr_nonce
from .serializers import clean_text


SESSION_KEY = "review_guest_id"
QR_SALT = "alfonso.reviews.qr.v1"
FORM_SALT = "alfonso.reviews.form.v1"
MIN_FORM_SECONDS = 2
FORM_MAX_AGE = 1800
COOLDOWN_SECONDS = 30


def session_fingerprint(session):
    try:
        identity = str(UUID(session[SESSION_KEY]))
    except (KeyError, ValueError, TypeError, AttributeError) as error:
        raise PublicAPIError("REVIEW_FORM_INVALID", 403) from error
    return salted_hmac("reviews.guest", identity, algorithm="sha256").hexdigest()


def qr_token(qr):
    return signing.Signer(salt=QR_SALT).sign(qr.nonce)


def public_url(qr):
    origin = settings.REVIEWS_FRONTEND_ORIGIN
    parsed = urlsplit(origin)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc or parsed.path not in {"", "/"} or parsed.query or parsed.fragment or parsed.username:
        raise PublicAPIError("INFRASTRUCTURE_UNAVAILABLE", 503)
    return origin.rstrip("/") + "/comentarios#token=" + quote(qr_token(qr), safe="")


def qr_data(qr):
    return {"revision": qr.revision, "active": qr.active,
            "url": public_url(qr) if qr.active else None, "updated_at": qr.updated_at.isoformat()}


def current_qr(context):
    manager_actor(context, "reviews.manage_reviews")
    return ReviewQR.objects.filter(restaurant=public_restaurant()).first()


def change_qr(context, expected_revision, *, revoke=False):
    actor = manager_actor(context, "reviews.manage_reviews")
    with restaurant_transaction(public_restaurant().pk) as restaurant:
        row = ReviewQR.objects.filter(restaurant=restaurant).first()
        if (row.revision if row else None) != expected_revision or (revoke and row is None):
            raise PublicAPIError("REVIEW_QR_CHANGED", 409)
        if row is None:
            row = ReviewQR(restaurant=restaurant, updated_by=actor)
        else:
            row.revision += 1
            row.nonce = new_qr_nonce()
        row.active, row.updated_at, row.updated_by = not revoke, timezone.now(), actor
        row.save()
        return row


def _nonce(token):
    try:
        nonce = signing.Signer(salt=QR_SALT).unsign(token)
        if len(nonce) != 43:
            raise signing.BadSignature
        return nonce
    except (signing.BadSignature, TypeError, ValueError) as error:
        raise PublicAPIError("REVIEW_ACCESS_INVALID", 404) from error


def open_form(token, session):
    nonce = _nonce(token)
    if not ReviewQR.objects.filter(nonce=nonce, active=True, restaurant__slug="alfonso").exists():
        raise PublicAPIError("REVIEW_ACCESS_INVALID", 404)
    data = {"qr": nonce, "session": session_fingerprint(session), "id": str(uuid4()), "issued_at": timezone.now().timestamp()}
    return {"form_token": signing.dumps(data, salt=FORM_SALT), "minimum_wait_seconds": MIN_FORM_SECONDS}


def receipt(review):
    return {"id": str(review.pk), "received": True, "created_at": review.created_at.isoformat()}


def submit(session, *, form_token, name, comment, website=""):
    name = clean_text(name, minimum=2, maximum=80)
    comment = clean_text(comment, minimum=5, maximum=2000, multiline=True)
    if website:
        raise PublicAPIError("INVALID_INPUT")
    fingerprint = session_fingerprint(session)
    try:
        data = signing.loads(form_token, salt=FORM_SALT, max_age=FORM_MAX_AGE)
        submission_id = UUID(data["id"])
        if data["session"] != fingerprint:
            raise signing.BadSignature
        issued_at = float(data["issued_at"])
        if not math.isfinite(issued_at):
            raise signing.BadSignature
    except (signing.BadSignature, TypeError, KeyError, ValueError) as error:
        raise PublicAPIError("REVIEW_FORM_INVALID", 403) from error
    with restaurant_transaction(public_restaurant().pk) as restaurant:
        qr = ReviewQR.objects.filter(restaurant=restaurant, nonce=data["qr"], active=True).first()
        if qr is None:
            raise PublicAPIError("REVIEW_ACCESS_INVALID", 404)
        existing = Review.objects.filter(submission_id=submission_id).first()
        if existing:
            if (existing.session_fingerprint, existing.name, existing.comment) != (fingerprint, name, comment):
                raise PublicAPIError("REVIEW_FORM_REUSED", 409)
            return receipt(existing)
        reference = timezone.now()
        remaining = MIN_FORM_SECONDS - (reference.timestamp() - issued_at)
        if remaining > 0:
            raise PublicAPIError("REVIEW_TOO_FAST", 429)
        if Review.objects.filter(qr__restaurant=restaurant, session_fingerprint=fingerprint,
                                 created_at__gt=reference - timedelta(seconds=COOLDOWN_SECONDS)).exists():
            raise PublicAPIError("REVIEW_COOLDOWN", 429)
        row = Review.objects.create(qr=qr, qr_revision=qr.revision, submission_id=submission_id,
            session_fingerprint=fingerprint, name=name, comment=comment, created_at=reference, updated_at=reference)
        return receipt(row)


def review_data(row):
    return {"id": str(row.pk), "name": row.name, "comment": row.comment, "created_at": row.created_at.isoformat(),
            "status": row.status, "revision": row.revision}


def list_reviews(context, *, page=1, status="new"):
    manager_actor(context, "reviews.manage_reviews")
    rows = Review.objects.filter(qr__restaurant=public_restaurant())
    if status != "all":
        rows = rows.filter(status=status)
    start = (page - 1) * 25
    data = [review_data(row) for row in rows.order_by("-created_at", "-id")[start:start + 26]]
    return {"reviews": data[:25], "has_more": len(data) > 25, "page": page}


def manage_review(context, review_id, *, expected_revision, status):
    actor = manager_actor(context, "reviews.manage_reviews")
    if status not in Review.Status.values:
        raise PublicAPIError("INVALID_INPUT")
    with restaurant_transaction(public_restaurant().pk) as restaurant:
        try:
            row = Review.objects.get(pk=review_id, qr__restaurant=restaurant)
        except Review.DoesNotExist as error:
            raise Http404 from error
        if row.revision != expected_revision:
            raise PublicAPIError("REVIEW_CHANGED", 409)
        if row.status != status:
            row.status, row.revision, row.updated_at, row.managed_by = status, row.revision + 1, timezone.now(), actor
            row.save(update_fields=["status", "revision", "updated_at", "managed_by"])
        return review_data(row)
