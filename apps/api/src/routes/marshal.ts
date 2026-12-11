import { Router } from 'express';
import { randomUUID } from 'crypto';
import { requireAuth, requireTenant } from '../middleware/auth';
import { sendSuccess, sendError } from '../utils/response';
import { Order } from '../models/Order';
import { MarshalShipment } from '../models/MarshalShipment';
import { InventoryIntelligenceService } from '../services/InventoryIntelligenceService';
import {
  MarshalLogisticsService,
  MarshalApiError,
  mapMarshalPhaseToJodoStatus,
  type MarshalDocType,
  type MarshalShippingMode,
} from '../services/marshalLogistics';

const router = Router();
router.use(requireAuth, requireTenant);

function handleMarshalError(res: any, err: unknown, next: any) {
  if (err instanceof MarshalApiError) {
    return res.status(err.statusCode).json({
      success: false,
      message: err.message,
      code: err.code,
      requestId: err.requestId,
    });
  }
  return next(err);
}

router.get('/status', (_req, res) => {
  sendSuccess(res, {
    configured: MarshalLogisticsService.isConfigured(),
    baseUrl: MarshalLogisticsService.getBaseUrl(),
  });
});

router.get('/catalog', async (_req, res, next) => {
  try {
    const result = await MarshalLogisticsService.getCatalog();
    sendSuccess(res, result.data ?? result);
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

router.get('/inventory', async (req, res, next) => {
  try {
    const warehouseId = typeof req.query.warehouseId === 'string' ? req.query.warehouseId : undefined;
    const sku = typeof req.query.sku === 'string' ? req.query.sku : undefined;
    const result = await MarshalLogisticsService.getInventory({ warehouseId, sku });
    sendSuccess(res, result.data ?? result);
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

router.get('/events', async (req, res, next) => {
  try {
    const after = typeof req.query.after === 'string' ? req.query.after : undefined;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : 50;
    const result = await MarshalLogisticsService.getEvents(after, limit);
    sendSuccess(res, result);
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

router.get('/orders/:orderId/shipments', async (req, res, next) => {
  try {
    const shipments = await MarshalShipment.find({
      orderId: req.params.orderId,
      tenantId: req.auth!.tenantId,
      storeId: req.auth!.storeId,
    })
      .sort({ createdAt: -1 })
      .lean();
    sendSuccess(res, shipments);
  } catch (err) {
    next(err);
  }
});

router.post('/orders/:orderId/submit', async (req, res, next) => {
  try {
    const order = await Order.findOne({
      _id: req.params.orderId,
      tenantId: req.auth!.tenantId,
      storeId: req.auth!.storeId,
    });
    if (!order) return sendError(res, 'Order not found', 404);

    const result = await MarshalLogisticsService.submitOrder(order);
    sendSuccess(res, result, 'Order submitted to Marshal Logistics');
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

router.post('/orders/:orderId/fulfillments', async (req, res, next) => {
  try {
    const order = await Order.findOne({
      _id: req.params.orderId,
      tenantId: req.auth!.tenantId,
      storeId: req.auth!.storeId,
    });
    if (!order) return sendError(res, 'Order not found', 404);

    const { warehouseId, mode = 'PTL', lines, notifyCustomer = true, submitOrderFirst = true } = req.body;
    if (!warehouseId) return sendError(res, 'warehouseId is required', 400);
    if (!Array.isArray(lines) || lines.length === 0) {
      return sendError(res, 'At least one fulfillment line is required', 400);
    }

    if (submitOrderFirst) {
      await MarshalLogisticsService.submitOrder(order);
    }

    const existingCount = await MarshalShipment.countDocuments({ orderId: order._id });
    const suffix = String.fromCharCode(65 + (existingCount % 26));
    const externalFulfillmentId = `${order.orderNumber}-${suffix}-${randomUUID().slice(0, 4)}`;

    const createdRes = await MarshalLogisticsService.createFulfillment({
      externalOrderId: order.orderNumber,
      externalFulfillmentId,
      warehouseId,
      mode: mode as MarshalShippingMode,
      lines,
    });

    const f = createdRes.data ?? createdRes;
    const mapped = mapMarshalPhaseToJodoStatus(f.phase);

    const shipment = await MarshalShipment.create({
      tenantId: req.auth!.tenantId,
      storeId: req.auth!.storeId,
      orderId: order._id,
      externalOrderId: order.orderNumber,
      externalFulfillmentId,
      marshalFulfillmentId: f.id,
      warehouseId,
      mode,
      phase: f.phase || 'created',
      jodoStatusCode: mapped.statusCode,
      jodoStatusLabel: mapped.statusLabel,
      version: f.version || 1,
      quoteAmountPaise: f.quoteAmountPaise,
      lines: lines.map((l: any) => {
        const orderItem = order.items.find((item: any) => item.sku === l.externalLineId);
        return {
          externalLineId: l.externalLineId,
          sku: orderItem?.sku || l.externalLineId,
          quantity: l.quantity,
          cartonsPerUnit: l.cartonsPerUnit,
        };
      }),
      rawSnapshot: f,
    });

    // Determine whether all order items are now covered across Marshal shipments
    const allShipments = await MarshalShipment.find({ orderId: order._id }).lean();
    const fulfilledQtyByLine = new Map<string, number>();
    for (const s of allShipments) {
      for (const l of s.lines || []) {
        fulfilledQtyByLine.set(
          l.externalLineId,
          (fulfilledQtyByLine.get(l.externalLineId) || 0) + l.quantity
        );
      }
    }
    const isFullyCovered = order.items.every(
      (item: any) => (fulfilledQtyByLine.get(item.sku) || 0) >= item.quantity
    );

    if (!order.fulfillments) order.fulfillments = [];
    order.fulfillments.push({
      carrier: 'marshal',
      trackingNumber: f.id,
      notifyCustomer: Boolean(notifyCustomer),
      marshalFulfillmentId: f.id,
      externalFulfillmentId,
      warehouseId,
      mode,
      phase: f.phase || 'created',
      statusCode: mapped.statusCode,
      createdAt: new Date(),
    });
    order.fulfillmentStatus = isFullyCovered ? 'fulfilled' : 'partial';
    await order.save();

    if (isFullyCovered) {
      await InventoryIntelligenceService.fulfillOrderReservation(
        req.auth!.tenantId,
        req.auth!.storeId,
        order._id
      ).catch((err: unknown) => console.error('[Marshal] Fulfill reservation error:', err));
    }

    sendSuccess(res, { shipment, order }, 'Marshal Logistics fulfillment created', 201);
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

router.post('/fulfillments/:marshalId/sync', async (req, res, next) => {
  try {
    const shipment = await MarshalShipment.findOne({
      marshalFulfillmentId: req.params.marshalId,
      tenantId: req.auth!.tenantId,
      storeId: req.auth!.storeId,
    });
    if (!shipment) return sendError(res, 'Marshal shipment not found', 404);

    const remoteRes = await MarshalLogisticsService.getFulfillment(shipment.marshalFulfillmentId);
    const f = remoteRes.data ?? remoteRes;
    const mapped = mapMarshalPhaseToJodoStatus(f.phase);

    shipment.phase = f.phase || shipment.phase;
    shipment.version = f.version || shipment.version;
    shipment.quoteAmountPaise = f.quoteAmountPaise ?? shipment.quoteAmountPaise;
    shipment.jodoStatusCode = mapped.statusCode;
    shipment.jodoStatusLabel = mapped.statusLabel;
    shipment.rawSnapshot = f;
    await shipment.save();

    await Order.updateOne(
      {
        _id: shipment.orderId,
        'fulfillments.marshalFulfillmentId': shipment.marshalFulfillmentId,
      },
      {
        $set: {
          'fulfillments.$.phase': shipment.phase,
          'fulfillments.$.statusCode': shipment.jodoStatusCode,
        },
      }
    );

    sendSuccess(res, shipment, 'Shipment synced from Marshal Logistics');
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

router.post('/fulfillments/:marshalId/actions', async (req, res, next) => {
  try {
    const shipment = await MarshalShipment.findOne({
      marshalFulfillmentId: req.params.marshalId,
      tenantId: req.auth!.tenantId,
      storeId: req.auth!.storeId,
    });
    if (!shipment) return sendError(res, 'Marshal shipment not found', 404);

    const { type, expectedVersion, ...extra } = req.body;
    if (!type) return sendError(res, 'Action type is required', 400);

    const version = Number.isInteger(expectedVersion) ? expectedVersion : shipment.version;
    const actionRes = await MarshalLogisticsService.performAction(
      shipment.marshalFulfillmentId,
      type,
      version,
      extra
    );
    const f = actionRes.data ?? actionRes;
    const mapped = mapMarshalPhaseToJodoStatus(f.phase);

    shipment.phase = f.phase || shipment.phase;
    shipment.version = f.version || shipment.version;
    shipment.quoteAmountPaise = f.quoteAmountPaise ?? shipment.quoteAmountPaise;
    shipment.jodoStatusCode = mapped.statusCode;
    shipment.jodoStatusLabel = mapped.statusLabel;
    shipment.rawSnapshot = f;
    await shipment.save();

    await Order.updateOne(
      {
        _id: shipment.orderId,
        'fulfillments.marshalFulfillmentId': shipment.marshalFulfillmentId,
      },
      {
        $set: {
          'fulfillments.$.phase': shipment.phase,
          'fulfillments.$.statusCode': shipment.jodoStatusCode,
        },
      }
    );

    sendSuccess(res, shipment, `Action "${type}" completed`);
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

router.get('/fulfillments/:marshalId/documents', async (req, res, next) => {
  try {
    const result = await MarshalLogisticsService.getDocuments(req.params.marshalId);
    sendSuccess(res, result);
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

router.get('/fulfillments/:marshalId/documents/:docType', async (req, res, next) => {
  try {
    const docType = req.params.docType as MarshalDocType;
    if (!['label', 'consignment_note', 'pod_form'].includes(docType)) {
      return sendError(res, 'Invalid document type', 400);
    }
    const pdfBuffer = await MarshalLogisticsService.downloadDocument(req.params.marshalId, docType);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="marshal-${req.params.marshalId}-${docType}.pdf"`
    );
    res.send(pdfBuffer);
  } catch (err) {
    handleMarshalError(res, err, next);
  }
});

export default router;
