from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import ClientPartyViewSet, VendorViewSet, ProductionPhaseViewSet, PurchaseOrderItemViewSet

router = DefaultRouter()
router.register('clients', ClientPartyViewSet, basename='po-clients')
router.register('vendors', VendorViewSet, basename='po-vendors')
router.register('phases', ProductionPhaseViewSet, basename='po-phases')
router.register('items', PurchaseOrderItemViewSet, basename='po-items')

urlpatterns = [
    path('', include(router.urls)),
]
