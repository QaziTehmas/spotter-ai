from django.urls import path

from . import views


urlpatterns = [
    path("health/", views.health, name="health"),
    path("locations/", views.location_suggestions, name="location-suggestions"),
    path("plan/", views.plan_trip, name="plan-trip"),
]
