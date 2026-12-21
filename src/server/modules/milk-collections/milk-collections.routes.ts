import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize, authorizeRoleOrPermission } from '../../middleware/authorize.js';
import { csrfProtection } from '../../middleware/csrf.js';
import { validate } from '../../lib/validation.js';
import { uuidParamSchema } from '../../lib/paramSchemas.js';
import {
  createFarmerSchema,
  createVillageSchema,
  createVillageStopSchema,
  collectionRouteManifestQuerySchema,
  collectionRouteStopsQuerySchema,
  milkCollectionDateQuerySchema,
  saveMilkCollectionSchema,
  submitMilkCollectionSchema,
  usualQuantitiesQuerySchema,
  saveCollectionRouteStopsSchema,
  assignCollectionRouteAgentsSchema,
  agentCollectionDashboardQuerySchema,
  farmerMilkReportQuerySchema,
  billingCollectionsQuerySchema,
  saveMilkVehicleLoadSchema,
  saveMilkVehicleShiftLoadSchema,
  saveVillageIndividualCollectionSchema,
  updateFarmerSchema,
  updateVillageStopSchema,
} from './milk-collections.types.js';
import * as controller from './milk-collections.controller.js';

const router = Router();

router.use(authenticate);

// delivery_agent reaches this to view their own assigned villages (the
// result is scoped to their assignments in the controller/service) even
// without the org-wide milk_collection permission.
router.get('/', authorizeRoleOrPermission('delivery_agent', 'milk_collection'), validate({ query: milkCollectionDateQuerySchema }), controller.listSummary);
router.get('/agent-dashboard', validate({ query: agentCollectionDashboardQuerySchema }), controller.getAgentDashboard);
router.get('/routes', authorize('milk_collection'), controller.listCollectionRoutes);
router.get('/route-stops', authorize('milk_collection'), validate({ query: collectionRouteStopsQuerySchema }), controller.getCollectionRouteStops);
router.get('/route-manifest', authorize('milk_collection'), validate({ query: collectionRouteManifestQuerySchema }), controller.getCollectionRouteManifest);
router.get('/usual-quantities', authorizeRoleOrPermission('delivery_agent', 'milk_collection'), validate({ query: usualQuantitiesQuerySchema }), controller.getUsualQuantities);
router.get('/farmer-report', authorize('milk_collection'), validate({ query: farmerMilkReportQuerySchema }), controller.getFarmerMilkReport);
// Billing's review of collected milk (morning + evening combined) and its CSV export.
router.get('/billing-review', authorize('billing'), validate({ query: billingCollectionsQuerySchema }), controller.getBillingReview);
router.get('/billing-review/csv', authorize('billing'), validate({ query: billingCollectionsQuerySchema }), controller.exportBillingCsv);
// delivery_agent needs this to sync the offline farmer roster for slip
// ingestion, even on accounts without the milk_collection permission.
router.get('/villages', authorizeRoleOrPermission('delivery_agent', 'milk_collection'), controller.listVillages);
router.put('/route-stops', authorize('milk_collection'), csrfProtection, validate({ body: saveCollectionRouteStopsSchema }), controller.saveCollectionRouteStops);
router.put('/route-agents', authorize('milk_collection'), csrfProtection, validate({ body: assignCollectionRouteAgentsSchema }), controller.assignCollectionRouteAgents);
router.post('/villages', authorize('milk_collection'), csrfProtection, validate({ body: createVillageSchema }), controller.createVillage);
router.delete('/villages/:id', authorize('milk_collection'), csrfProtection, validate({ params: uuidParamSchema }), controller.deleteVillage);
router.post('/village-stops', authorize('milk_collection'), csrfProtection, validate({ body: createVillageStopSchema }), controller.createVillageStop);
router.put('/village-stops/:id', authorize('milk_collection'), csrfProtection, validate({ params: uuidParamSchema, body: updateVillageStopSchema }), controller.updateVillageStop);
router.delete('/village-stops/:id', authorize('milk_collection'), csrfProtection, validate({ params: uuidParamSchema }), controller.removeVillageStop);
router.post('/farmers', authorize('milk_collection'), csrfProtection, validate({ body: createFarmerSchema }), controller.createFarmer);
router.put('/farmers/:id', authorize('milk_collection'), csrfProtection, validate({ params: uuidParamSchema, body: updateFarmerSchema }), controller.updateFarmer);
router.delete('/farmers/:id', authorize('milk_collection'), csrfProtection, validate({ params: uuidParamSchema }), controller.removeFarmer);
router.post('/', authorizeRoleOrPermission('delivery_agent', 'milk_collection'), csrfProtection, validate({ body: saveMilkCollectionSchema }), controller.saveEntry);
router.post('/submissions', authorizeRoleOrPermission('delivery_agent', 'milk_collection'), csrfProtection, validate({ body: submitMilkCollectionSchema }), controller.submitShift);
router.post('/individual-records', authorize('milk_collection'), csrfProtection, validate({ body: saveVillageIndividualCollectionSchema }), controller.saveIndividualRecord);
router.delete('/individual-records/:id', authorize('milk_collection'), csrfProtection, validate({ params: uuidParamSchema }), controller.removeIndividualRecord);
router.post('/vehicle-loads', authorize('milk_collection'), csrfProtection, validate({ body: saveMilkVehicleLoadSchema }), controller.saveVehicleLoad);
router.post('/vehicle-shift-loads', authorize('milk_collection'), csrfProtection, validate({ body: saveMilkVehicleShiftLoadSchema }), controller.saveVehicleShiftLoad);
router.delete('/vehicle-shift-loads/:id', authorize('milk_collection'), csrfProtection, validate({ params: uuidParamSchema }), controller.removeVehicleShiftLoad);
router.delete('/:id', authorize('milk_collection'), csrfProtection, validate({ params: uuidParamSchema }), controller.removeEntry);

export default router;
