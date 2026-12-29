"""El acceso público usa email; ModelBackend permanece para identidades históricas internas."""
from django.contrib.auth import get_user_model
from django.contrib.auth.backends import ModelBackend
from .models import normalize_email


class EmailBackend(ModelBackend):
    def authenticate(self, request, username=None, password=None, email=None, **kwargs):
        if email is None or password is None:
            return None
        User = get_user_model()
        try:
            user = User.objects.get(email=normalize_email(email))
        except User.DoesNotExist:
            User().set_password(password)
            return None
        if user.check_password(password) and self.user_can_authenticate(user):
            return user
