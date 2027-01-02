from django.urls import path
from . import views

app_name = "manager_reviews"
urlpatterns = [
    path("qr/", views.QRView.as_view()),
    path("qr/revoke/", views.RevokeQRView.as_view()),
    path("qr/download/", views.QRDownloadView.as_view()),
    path("", views.ReviewListView.as_view()),
    path("<uuid:review_id>/", views.ManageReviewView.as_view()),
]
