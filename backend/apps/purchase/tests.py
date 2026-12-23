from datetime import date, timedelta
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from rest_framework.test import APIClient

from .models import ClientParty, ProductionPhase, PurchaseOrderItem, Vendor

User = get_user_model()


class POManagerTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username='po_admin',
            password='Password123!',
            role='admin',
            is_superuser=True,
            is_staff=True,
        )
        self.client = APIClient()
        self.client.force_authenticate(user=self.admin)

    def test_default_phases_seeded(self):
        self.assertTrue(ProductionPhase.objects.filter(name='Pattern Manufacturing', default_lead_days=5).exists())
        self.assertTrue(ProductionPhase.objects.filter(name='Casting Manufacturing', default_lead_days=8).exists())
        self.assertTrue(ProductionPhase.objects.filter(name='Painting', default_lead_days=4).exists())
        self.assertTrue(ProductionPhase.objects.filter(name='Inspection and Packaging', default_lead_days=2).exists())
        self.assertTrue(ProductionPhase.objects.filter(name='Delivered', is_terminal=True).exists())

    def test_create_po_item_and_receive_stock(self):
        party = ClientParty.objects.create(name='Test Client')
        casting = ProductionPhase.objects.get(slug='casting-manufacturing')
        deliv = (date.today() + timedelta(days=5)).isoformat()
        res = self.client.post('/api/purchase/items/', {
            'po_number': '3349135',
            'line_number': '7',
            'client': party.id,
            'is_urgent': True,
            'drawing_number': '43241',
            'item_name': 'ANCHORING FOOT',
            'ordered_qty': 20,
            'received_qty': 0,
            'delivery_date': deliv,
            'current_phase': casting.id,
            'responsible_person': 'satish',
        }, format='json')
        self.assertEqual(res.status_code, 201)
        item_id = res.data['id']

        stock_res = self.client.post(f'/api/purchase/items/{item_id}/receive_stock/', {
            'qty_delta': 5,
            'challan_ref': 'CH-101',
        }, format='json')
        self.assertEqual(stock_res.status_code, 200)
        self.assertEqual(stock_res.data['received_qty'], 5)
        self.assertEqual(stock_res.data['pending_qty'], 15)

    def test_feasibility_check_30_vs_45_days(self):
        machining = ProductionPhase.objects.get(slug='machining')
        painting = ProductionPhase.objects.get(slug='painting')
        req_40 = (date.today() + timedelta(days=40)).isoformat()

        r1 = self.client.post('/api/purchase/items/check_feasibility/', {
            'ordered_qty': 10,
            'requested_delivery_date': req_40,
            'phase_ids': [machining.id],
        }, format='json')
        self.assertEqual(r1.status_code, 200)
        self.assertEqual(r1.data['baseline_days'], 30)
        self.assertEqual(r1.data['verdict'], 'FEASIBLE')
        self.assertNotEqual(date.fromisoformat(r1.data['suggested_delivery_date']).weekday(), 0)

        r2 = self.client.post('/api/purchase/items/check_feasibility/', {
            'ordered_qty': 10,
            'requested_delivery_date': req_40,
            'phase_ids': [machining.id, painting.id],
        }, format='json')
        self.assertEqual(r2.status_code, 200)
        self.assertEqual(r2.data['baseline_days'], 45)
        self.assertEqual(r2.data['verdict'], 'DELAYED')

    def test_csv_import_matching_google_sheet_format(self):
        csv_content = (
            'p.o no,line no-,,drg no,item name,qty,delivery date4,STATUS,supp/vend,resp,stock,party\n'
            '3345752,4,U,2523204-02,ELBOWS,43,10/19/2026,casting,sun cast,satish,5 STOCK,Client Alpha\n'
        ).encode('utf-8')
        upload = SimpleUploadedFile('orders.csv', csv_content, content_type='text/csv')
        res = self.client.post('/api/purchase/items/import_excel/', {'file': upload})
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['created_count'], 1)
        item = PurchaseOrderItem.objects.get(po_number='3345752')
        self.assertTrue(item.is_urgent)
        self.assertEqual(item.received_qty, 5)
        self.assertEqual(item.client.name, 'Client Alpha')

    def test_phase_deadline_and_send_reminder(self):
        party = ClientParty.objects.create(name='Alert Client')
        casting = ProductionPhase.objects.get(slug='casting-manufacturing')
        deliv = (date.today() + timedelta(days=20)).isoformat()
        res = self.client.post('/api/purchase/items/', {
            'po_number': '999001',
            'client': party.id,
            'drawing_number': 'DRG-99',
            'item_name': 'TEST RING',
            'ordered_qty': 10,
            'delivery_date': deliv,
            'current_phase': casting.id,
            'responsible_person': 'po_admin',
        }, format='json')
        self.assertEqual(res.status_code, 201)
        self.assertIsNotNone(res.data['phase_deadline'])
        self.assertEqual(res.data['days_in_phase'], 0)

        rem_res = self.client.post(f"/api/purchase/items/{res.data['id']}/send_reminder/", {}, format='json')
        self.assertEqual(rem_res.status_code, 200)
        self.assertEqual(rem_res.data['sent_to'], 'po_admin')

        ai_res = self.client.get('/api/purchase/items/ai_insights/')
        self.assertEqual(ai_res.status_code, 200)
        self.assertIn('executive_summary', ai_res.data)
        self.assertIsInstance(ai_res.data['insights'], list)

    def test_mobile_my_orders_and_handover_phase(self):
        party = ClientParty.objects.create(name='Mobile Client')
        casting = ProductionPhase.objects.get(slug='casting-manufacturing')
        machining = ProductionPhase.objects.get(slug='machining')
        op = User.objects.create_user(username='satish', password='Password123!', role='operator')
        item = PurchaseOrderItem.objects.create(
            po_number='777001',
            client=party,
            drawing_number='DRG-77',
            item_name='SLEEVE',
            ordered_qty=10,
            delivery_date=date.today() + timedelta(days=10),
            current_phase=casting,
            responsible_person='satish',
        )
        op_client = APIClient()
        op_client.force_authenticate(user=op)

        my_res = op_client.get('/api/purchase/items/my_orders/')
        self.assertEqual(my_res.status_code, 200)
        self.assertEqual(my_res.data['count'], 1)
        self.assertEqual(my_res.data['items'][0]['po_number'], '777001')

        ho_res = op_client.post(f'/api/purchase/items/{item.id}/handover_phase/', {
            'next_phase_id': machining.id,
            'next_responsible_person': 'po_admin',
            'qty_delta': 4,
            'notes': 'Partial casting batch',
        }, format='json')
        self.assertEqual(ho_res.status_code, 200)
        self.assertEqual(ho_res.data['phase_name'], 'Casting Manufacturing')
        self.assertEqual(ho_res.data['phase_completed_qty'], 4)
        self.assertEqual(ho_res.data['received_qty'], 0)

        ho_done = op_client.post(f'/api/purchase/items/{item.id}/handover_phase/', {
            'next_phase_id': machining.id,
            'next_responsible_person': 'po_admin',
            'qty_delta': 6,
            'notes': 'Casting done',
        }, format='json')
        self.assertEqual(ho_done.status_code, 200)
        self.assertEqual(ho_done.data['phase_name'], 'Machining')
        self.assertEqual(ho_done.data['responsible_person'], 'po_admin')
        self.assertEqual(ho_done.data['phase_completed_qty'], 0)
        self.assertEqual(ho_done.data['received_qty'], 0)

    def test_phase_completed_qty_and_reset_on_phase_change(self):
        party = ClientParty.objects.create(name='Phase Qty Client')
        casting = ProductionPhase.objects.get(slug='casting-manufacturing')
        machining = ProductionPhase.objects.get(slug='machining')
        item = PurchaseOrderItem.objects.create(
            po_number='888001',
            client=party,
            drawing_number='DRG-88',
            item_name='FLANGE',
            ordered_qty=20,
            delivery_date=date.today() + timedelta(days=15),
            current_phase=casting,
            responsible_person='satish',
        )

        res = self.client.post(f'/api/purchase/items/{item.id}/update_phase_qty/', {
            'qty_delta': 14,
        }, format='json')
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data['phase_completed_qty'], 14)

        over_res = self.client.post(f'/api/purchase/items/{item.id}/update_phase_qty/', {
            'qty_delta': 7,
        }, format='json')
        self.assertEqual(over_res.status_code, 400)

        patch_res = self.client.patch(f'/api/purchase/items/{item.id}/', {
            'current_phase': machining.id,
        }, format='json')
        self.assertEqual(patch_res.status_code, 200)
        self.assertEqual(patch_res.data['phase_completed_qty'], 0)

        ready = ProductionPhase.objects.get(is_terminal=True)
        ho_res = self.client.post(f'/api/purchase/items/{item.id}/update_phase_qty/', {
            'phase_completed_qty': 20,
            'next_phase_id': ready.id,
            'next_responsible_person': 'admin',
        }, format='json')
        self.assertEqual(ho_res.status_code, 200)
        self.assertEqual(ho_res.data['phase_name'], ready.name)
        self.assertEqual(ho_res.data['received_qty'], 20)
        self.assertEqual(ho_res.data['phase_completed_qty'], 0)

    def test_create_po_with_phase_route_steps(self):
        party = ClientParty.objects.create(name='Route Client')
        vendor = Vendor.objects.create(name='Route Vendor')
        vendor2 = Vendor.objects.create(name='Route Vendor 2')
        casting = ProductionPhase.objects.get(slug='casting-manufacturing')
        painting = ProductionPhase.objects.get(slug='painting')
        painting.default_responsible_person = 'rakesh'
        painting.save()

        res = self.client.post('/api/purchase/items/', {
            'po_number': '999001',
            'client': party.id,
            'drawing_number': 'DRG-99',
            'item_name': 'HOUSING',
            'ordered_qty': 15,
            'delivery_date': (date.today() + timedelta(days=30)).isoformat(),
            'route_steps': [
                {'phase': casting.id, 'vendors': [vendor.id, vendor2.id], 'responsible_person': 'satish'},
                {'phase': painting.id, 'vendors': [], 'responsible_person': ''},
            ],
        }, format='json')
        self.assertEqual(res.status_code, 201)
        self.assertEqual(res.data['phase_name'], 'Casting Manufacturing')
        self.assertEqual(res.data['vendor_name'], 'Route Vendor, Route Vendor 2')
        self.assertEqual(res.data['responsible_person'], 'satish')
        self.assertTrue(res.data['requires_painting'])
        self.assertEqual(len(res.data['phase_routes']), 3)
        self.assertEqual(res.data['phase_routes'][0]['step_label'], '1.1')
        self.assertEqual(res.data['phase_routes'][0]['vendor_names'], ['Route Vendor'])
        self.assertEqual(res.data['phase_routes'][1]['step_label'], '1.2')
        self.assertEqual(res.data['phase_routes'][1]['vendor_names'], ['Route Vendor 2'])
        self.assertEqual(res.data['phase_routes'][2]['responsible_person'], 'rakesh')

        # Single responsible person sees both 1.1 and 1.2 entries in mobile my_orders
        satish = User.objects.create_user(username='satish', password='Password123!', role='operator')
        self.client.force_authenticate(user=satish)
        my_res = self.client.get('/api/purchase/items/my_orders/')
        self.assertEqual(my_res.status_code, 200)
        satish_entries = [i for i in my_res.data['items'] if i['po_number'] == '999001']
        self.assertEqual(len(satish_entries), 2)
        self.assertEqual([e['step_label'] for e in satish_entries], ['1.1', '1.2'])
        self.assertEqual([e['ordered_qty'] for e in satish_entries], [15, 0])

        # Completing 1.1 moves parts to 1.2 (still Casting Manufacturing, Route Vendor 2)
        r1_id = res.data['phase_routes'][0]['id']
        r2_id = res.data['phase_routes'][1]['id']
        po_id = res.data['id']
        ho_res = self.client.post(f'/api/purchase/items/{po_id}/handover_phase/', {
            'source_route_id': r1_id,
            'next_route_id': r2_id,
            'next_phase_id': casting.id,
            'next_responsible_person': 'satish',
            'qty_delta': 6,
        }, format='json')
        self.assertEqual(ho_res.status_code, 200)
        my_res2 = self.client.get('/api/purchase/items/my_orders/')
        satish_entries2 = [i for i in my_res2.data['items'] if i['po_number'] == '999001']
        self.assertEqual([e['ordered_qty'] for e in satish_entries2], [15, 6])
        self.assertEqual([e['phase_completed_qty'] for e in satish_entries2], [6, 0])

    def test_partial_batch_forwarding_parallel_phases(self):
        party = ClientParty.objects.create(name='Batch Client')
        pattern = ProductionPhase.objects.get(slug='pattern-manufacturing')
        casting = ProductionPhase.objects.get(slug='casting-manufacturing')
        u_rakesh = User.objects.create_user(username='rakesh_b', password='Password123!', role='operator')
        u_next = User.objects.create_user(username='next_b', password='Password123!', role='operator')

        res = self.client.post('/api/purchase/items/', {
            'po_number': '1122334',
            'line_number': '5',
            'client': party.id,
            'drawing_number': '12145',
            'item_name': 'sample V2',
            'ordered_qty': 100,
            'delivery_date': (date.today() + timedelta(days=29)).isoformat(),
            'route_steps': [
                {'phase': pattern.id, 'vendors': [], 'responsible_person': 'rakesh_b'},
                {'phase': casting.id, 'vendors': [], 'responsible_person': 'next_b'},
            ],
        }, format='json')
        self.assertEqual(res.status_code, 201)
        item_id = res.data['id']

        c_rakesh = APIClient()
        c_rakesh.force_authenticate(user=u_rakesh)
        ho = c_rakesh.post(f'/api/purchase/items/{item_id}/handover_phase/', {
            'next_phase_id': casting.id,
            'next_responsible_person': 'next_b',
            'qty_delta': 50,
        }, format='json')
        self.assertEqual(ho.status_code, 200)
        routes = ho.data['phase_routes']
        self.assertEqual(routes[0]['completed_qty'], 50)
        self.assertEqual(routes[0]['active_qty'], 50)
        self.assertEqual(routes[1]['entered_qty'], 50)
        self.assertEqual(routes[1]['active_qty'], 50)

        c_next = APIClient()
        c_next.force_authenticate(user=u_next)
        my_next = c_next.get('/api/purchase/items/my_orders/')
        self.assertEqual(my_next.status_code, 200)
        self.assertEqual(my_next.data['count'], 1)
        self.assertEqual(my_next.data['items'][0]['po_number'], '1122334')
        self.assertEqual(my_next.data['items'][0]['phase_name'], 'Casting Manufacturing')
        self.assertEqual(my_next.data['items'][0]['ordered_qty'], 50)
        self.assertEqual(my_next.data['items'][0]['phase_completed_qty'], 0)


    def test_po_number_lookup_returns_all_lines_and_delivered_items_without_matching_other_fields(self):
        party = ClientParty.objects.create(name='Lookup Customer')
        phase = ProductionPhase.objects.get(slug='casting-manufacturing')
        delivered = ProductionPhase.objects.get(is_terminal=True, name='Delivered')
        common = {'client': party, 'item_name': 'Housing', 'ordered_qty': 100,
                  'delivery_date': date.today() + timedelta(days=7), 'responsible_person': 'Lookup Owner'}
        first = PurchaseOrderItem.objects.create(po_number='PO-LOOK-123', line_number='1', drawing_number='DRW-1', current_phase=phase, **common)
        second = PurchaseOrderItem.objects.create(po_number='PO-LOOK-123', line_number='2', drawing_number='DRW-2', current_phase=delivered, **common)
        PurchaseOrderItem.objects.create(po_number='UNRELATED', line_number='1', drawing_number='PO-LOOK-123', current_phase=phase, **common)
        response = self.client.get('/api/purchase/items/', {'po_number': '  po-look-123  '})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual({row['id'] for row in response.data}, {first.pk, second.pk})
        rows = {row['id']: row for row in response.data}
        self.assertEqual(rows[first.pk]['responsible_person'], 'Lookup Owner')
        self.assertEqual(rows[first.pk]['phase_name'], phase.name)
        self.assertTrue(rows[second.pk]['phase_is_terminal'])
        partial = self.client.get('/api/purchase/items/', {'po_number': 'LOOK-12'})
        self.assertEqual({row['id'] for row in partial.data}, {first.pk, second.pk})
        self.assertEqual(self.client.get('/api/purchase/items/', {'po_number': 'NOT-FOUND'}).data, [])


    def test_unified_lookup_normalizes_identifiers_ranks_exact_matches_and_keeps_customer_filter(self):
        party = ClientParty.objects.create(name='Unified Lookup Customer')
        other = ClientParty.objects.create(name='Other Lookup Customer')
        phase = ProductionPhase.objects.get(slug='casting-manufacturing')
        common = {'client': party, 'item_name': 'Pump casing', 'ordered_qty': 120, 'current_phase': phase,
                  'delivery_date': date.today() + timedelta(days=7), 'responsible_person': 'Lookup Owner'}
        first = PurchaseOrderItem.objects.create(po_number='PO-26-7100', line_number='1', drawing_number='MT-4200-02', **common)
        second = PurchaseOrderItem.objects.create(po_number='PO-26-7100', line_number='2', drawing_number='MT-4201-02', **common)
        partial = PurchaseOrderItem.objects.create(po_number='AAA-PO267100-EXTRA', line_number='1', drawing_number='ZZ-22', **{**common, 'delivery_date': date.today()})
        foreign = PurchaseOrderItem.objects.create(po_number='PO-26-7100', line_number='1', drawing_number='XX-123', **{**common, 'client': other})
        response = self.client.get('/api/purchase/items/', {'lookup': '  po 26 7100  '})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual({row['id'] for row in response.data[:3]}, {first.pk, second.pk, foreign.pk})
        self.assertEqual(response.data[-1]['id'], partial.pk)
        suffix = self.client.get('/api/purchase/items/', {'lookup': '7100', 'client': party.pk})
        self.assertEqual({row['id'] for row in suffix.data}, {first.pk, second.pk, partial.pk})
        drawing = self.client.get('/api/purchase/items/', {'lookup': 'mt 4200-02'})
        self.assertEqual([row['id'] for row in drawing.data], [first.pk])
        part = self.client.get('/api/purchase/items/', {'lookup': 'PUMP   CASING', 'client': other.pk})
        self.assertEqual([row['id'] for row in part.data], [foreign.pk])
        self.assertEqual(self.client.get('/api/purchase/items/', {'lookup': '---'}).data, [])
        self.assertEqual(self.client.get('/api/purchase/items/', {'lookup': 'no-such-part'}).data, [])


    def test_unified_lookup_finds_current_and_routed_responsible_people_without_duplicates(self):
        from .models import POPhaseRoute
        party = ClientParty.objects.create(name='Person Search Customer')
        first_phase = ProductionPhase.objects.get(slug='casting-manufacturing')
        second_phase = ProductionPhase.objects.get(name='Painting')
        common = {'client': party, 'item_name': 'Housing', 'drawing_number': 'OWN-1', 'ordered_qty': 100,
                  'current_phase': first_phase, 'delivery_date': date.today() + timedelta(days=10)}
        current = PurchaseOrderItem.objects.create(po_number='OWNER-CURRENT', responsible_person=' Rakesh Patil ', **common)
        routed = PurchaseOrderItem.objects.create(po_number='OWNER-ROUTED', responsible_person='Someone Else', **common)
        POPhaseRoute.objects.create(po_item=routed, phase=first_phase, sequence=1, responsible_person='Rakesh Patil', completed_qty=25)
        POPhaseRoute.objects.create(po_item=routed, phase=second_phase, sequence=2, responsible_person='Rakesh Patil')
        PurchaseOrderItem.objects.create(po_number='OWNER-OTHER', responsible_person='Other Person', **common)
        for name in ['rakesh', 'RAKESH   PATIL', 'rakesh-patil']:
            response = self.client.get('/api/purchase/items/', {'lookup': name})
            self.assertEqual(response.status_code, 200, response.data)
            self.assertEqual([row['id'] for row in response.data], [current.pk, routed.pk])
        self.assertEqual(self.client.get('/api/purchase/items/', {'lookup': 'Unassigned Person'}).data, [])
