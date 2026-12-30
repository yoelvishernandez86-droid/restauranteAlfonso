from django.urls import path
from . import api_views as views

app_name = "manager_configuration"
urlpatterns = [
    path("", views.ConfigurationListView.as_view()),
    path("history/", views.ConfigurationHistoryView.as_view()),
    path("<int:version_id>/", views.ConfigurationDetailView.as_view()),
    path("<int:version_id>/validate/", views.ConfigurationValidateView.as_view()),
    path("<int:version_id>/activate/", views.ConfigurationActivateView.as_view()),
]
