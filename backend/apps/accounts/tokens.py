"""Tokens Django con caducidad; una versión persistida invalida cada enlace consumido."""
from django.contrib.auth.tokens import PasswordResetTokenGenerator


class EmailVerificationTokenGenerator(PasswordResetTokenGenerator):
    key_salt = "alfonso.accounts.email-verification"

    def _make_hash_value(self, user, timestamp):
        return f"{user.pk}{user.password}{timestamp}{user.email}{user.pending_email}{user.email_token_version}"


email_verification_token = EmailVerificationTokenGenerator()
