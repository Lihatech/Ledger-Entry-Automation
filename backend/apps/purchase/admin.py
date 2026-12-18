from django.contrib import admin
from .models import ClientParty, Vendor, ProductionPhase, PurchaseOrderItem, POItemPhaseLog

admin.site.register(ClientParty)
admin.site.register(Vendor)
admin.site.register(ProductionPhase)
admin.site.register(PurchaseOrderItem)
admin.site.register(POItemPhaseLog)
