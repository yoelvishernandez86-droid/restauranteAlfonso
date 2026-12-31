from django.urls import path
from .occupancy_views import FloorView, OccupancyCommandView, OccupancyCreateView, OccupancyHistoryView

urlpatterns = [
    path("floor/", FloorView.as_view()),
    path("occupancies/", OccupancyCreateView.as_view()),
    path("occupancies/<uuid:occupancy_id>/history/", OccupancyHistoryView.as_view()),
    path("occupancies/<uuid:occupancy_id>/<str:action>/", OccupancyCommandView.as_view()),
]
