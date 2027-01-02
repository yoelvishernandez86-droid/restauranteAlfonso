from django.urls import path
from . import views

app_name = "reviews"
urlpatterns = [
    path("session/", views.SessionView.as_view()),
    path("access/", views.AccessView.as_view()),
    path("", views.SubmissionView.as_view()),
]
