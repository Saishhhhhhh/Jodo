import axios, { AxiosError } from 'axios';
import { createHmac, createHash, randomUUID, timingSafeEqual } from 'crypto';
import { env } from '../config/env';
import type { IOrder } from '../models/Order';

export type MarshalShippingMode = 'PTL' | 'Rail' | 'FTL';
export type MarshalDocType = 'label' | 'consignment_note' | 'pod_form';

export interface MarshalCartonSpec {
  lengthCm: number;
  widthCm: number;
  heightCm: number;
  weightKg: number;
}

export interface MarshalFulfillmentLineInput {
  externalLineId: string;
  quantity: number;
  cartonsPerUnit?: MarshalCartonSpec[];
}

export interface MarshalCreateFulfillmentInput {
  externalOrderId: string;
  externalFulfillmentId: string;
  warehouseId: string;
  mode: MarshalShippingMode;
  lines: MarshalFulfillmentLineInput[];
  idempotencyKey?: string;
}

export class MarshalApiError extends Error {
  statusCode: number;
  code?: string;
  requestId?: string;
  details?: unknown;

  constructor(
    message: string,
    statusCode = 502,
    code?: string,
    requestId?: string,
    details?: unknown
  ) {
    super(message);
    this.name = 'MarshalApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.requestId = requestId;
    this.details = details;
  }
}

export function mapMarshalPhaseToJodoStatus(phase?: string): {
  statusCode?: number;
  statusLabel: string;
  orderFulfillmentStatus?: 'unfulfilled' | 'partial' | 'fulfilled' | 'returned';
} {
  switch (phase) {
    case 'in_transit':
      return { statusCode: 18, statusLabel: 'In Transit', orderFulfillmentStatus: 'fulfilled' };
    case 'delivered':
      return { statusCode: 7, statusLabel: 'Delivered', orderFulfillmentStatus: 'fulfilled' };
    case 'picked_up':
      return { statusLabel: 'Picked Up', orderFulfillmentStatus: 'fulfilled' };
    case 'out_for_delivery':
      return { statusLabel: 'Out for Delivery', orderFulfillmentStatus: 'fulfilled' };
    case 'released':
      return { statusLabel: 'Released' };
    case 'quote_accepted':
      return { statusLabel: 'Quote Accepted' };
    case 'quoted':
      return { statusLabel: 'Quoted' };
    case 'cancelled':
      return { statusLabel: 'Cancelled' };
    case 'exception':
      return { statusLabel: 'Exception' };
    default:
      return { statusLabel: phase || 'created' };
  }
}

export class MarshalLogisticsService {
  static getBaseUrl(): string {
    return env.MARSHAL_API_BASE_URL.replace(/\/+$/, '');
  }

  static isConfigured(): boolean {
    return Boolean(env.MARSHAL_API_KEY && env.MARSHAL_API_KEY.trim().length > 0);
  }

  private static getHeaders(idempotencyKey?: string, hasBody = false): Record<string, string> {
    if (!this.isConfigured()) {
      throw new MarshalApiError(
        'MARSHAL_API_KEY is not configured on the backend server',
        503,
        'MARSHAL_NOT_CONFIGURED'
      );
    }

    const headers: Record<string, string> = {
      Authorization: `Bearer ${env.MARSHAL_API_KEY!.trim()}`,
    };

    if (hasBody) {
      headers['Content-Type'] = 'application/json';
      const key = (idempotencyKey || `jodo-${randomUUID()}`).slice(0, 100);
      headers['Idempotency-Key'] = key.length >= 8 ? key : `jodo-${key}`.padEnd(8, '0');
    }

    return headers;
  }

  private static handleAxiosError(err: unknown): never {
    if (err instanceof MarshalApiError) throw err;
    const axErr = err as AxiosError<{ error?: { code?: string; message?: string; requestId?: string } }>;
    const status = axErr.response?.status || 502;
    const apiErr = axErr.response?.data?.error;
    throw new MarshalApiError(
      apiErr?.message || axErr.message || 'Marshal Logistics API request failed',
      status,
      apiErr?.code,
      apiErr?.requestId,
      axErr.response?.data
    );
  }

  static async getCatalog() {
    try {
      const res = await axios.get(`${this.getBaseUrl()}/catalog`, {
        headers: this.getHeaders(),
        timeout: 12_000,
      });
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static async getInventory(params?: { warehouseId?: string; sku?: string }) {
    try {
      const res = await axios.get(`${this.getBaseUrl()}/inventory`, {
        headers: this.getHeaders(),
        params,
        timeout: 12_000,
      });
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static buildOrderPayload(order: IOrder) {
    const addr = order.shippingAddress;
    const fullName = addr
      ? `${addr.firstName || ''} ${addr.lastName || ''}`.trim() || order.customerName
      : order.customerName;
    const fullAddress = addr
      ? [addr.address1, addr.address2, addr.state].filter(Boolean).join(', ')
      : 'Address pending';

    return {
      externalOrderId: order.orderNumber,
      currency: 'INR',
      invoiceReference: order.orderNumber,
      goodsValuePaise: Math.max(0, Math.round((order.totalAmount || 0) * 100)),
      destination: {
        name: fullName,
        address: fullAddress,
        city: addr?.city || 'Mumbai',
        pincode: addr?.zip || '400001',
        phone: (addr?.phone || '9000000000').replace(/\D/g, '').slice(-10) || '9000000000',
      },
      instructions: order.notes || undefined,
      lines: (order.items || []).map((item, idx) => ({
        externalLineId: String(item.sku || `LINE-${idx + 1}`),
        sku: String(item.sku || `SKU-${idx + 1}`),
        quantity: Math.max(1, Number(item.quantity) || 1),
      })),
    };
  }

  static async submitOrder(order: IOrder, idempotencyKey?: string) {
    try {
      const payload = this.buildOrderPayload(order);
      const key = idempotencyKey || `jodo-order-${order.orderNumber}`;
      const res = await axios.post(`${this.getBaseUrl()}/orders`, payload, {
        headers: this.getHeaders(key, true),
        timeout: 15_000,
      });
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static async listOrders(after?: string, limit = 20) {
    try {
      const res = await axios.get(`${this.getBaseUrl()}/orders`, {
        headers: this.getHeaders(),
        params: { after, limit },
        timeout: 12_000,
      });
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static async createFulfillment(input: MarshalCreateFulfillmentInput) {
    try {
      const key = input.idempotencyKey || `jodo-fulfill-${input.externalFulfillmentId}`;
      const res = await axios.post(
        `${this.getBaseUrl()}/fulfillments`,
        {
          externalOrderId: input.externalOrderId,
          externalFulfillmentId: input.externalFulfillmentId,
          warehouseId: input.warehouseId,
          mode: input.mode,
          lines: input.lines,
        },
        {
          headers: this.getHeaders(key, true),
          timeout: 15_000,
        }
      );
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static async getFulfillment(marshalFulfillmentId: string) {
    try {
      const res = await axios.get(
        `${this.getBaseUrl()}/fulfillments/${encodeURIComponent(marshalFulfillmentId)}`,
        {
          headers: this.getHeaders(),
          timeout: 12_000,
        }
      );
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static async performAction(
    marshalFulfillmentId: string,
    type: string,
    expectedVersion: number,
    extra: Record<string, unknown> = {},
    idempotencyKey?: string
  ) {
    try {
      const key =
        idempotencyKey || `jodo-act-${marshalFulfillmentId}-${type}-v${expectedVersion}-${randomUUID().slice(0, 8)}`;
      const res = await axios.post(
        `${this.getBaseUrl()}/fulfillments/${encodeURIComponent(marshalFulfillmentId)}/actions`,
        {
          type,
          expectedVersion,
          ...extra,
        },
        {
          headers: this.getHeaders(key, true),
          timeout: 15_000,
        }
      );
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static async getDocuments(marshalFulfillmentId: string) {
    try {
      const res = await axios.get(
        `${this.getBaseUrl()}/fulfillments/${encodeURIComponent(marshalFulfillmentId)}/documents`,
        {
          headers: this.getHeaders(),
          timeout: 12_000,
        }
      );
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static async downloadDocument(marshalFulfillmentId: string, docType: MarshalDocType): Promise<Buffer> {
    try {
      const res = await axios.get(
        `${this.getBaseUrl()}/fulfillments/${encodeURIComponent(marshalFulfillmentId)}/documents/${docType}`,
        {
          headers: this.getHeaders(),
          responseType: 'arraybuffer',
          timeout: 15_000,
        }
      );
      return Buffer.from(res.data);
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static async getEvents(after?: string, limit = 50) {
    try {
      const res = await axios.get(`${this.getBaseUrl()}/events`, {
        headers: this.getHeaders(),
        params: { after, limit },
        timeout: 12_000,
      });
      return res.data;
    } catch (err) {
      this.handleAxiosError(err);
    }
  }

  static verifyWebhookSignature(
    timestamp: string,
    eventId: string,
    signature: string,
    rawBody: string
  ): { valid: boolean; reason?: string } {
    const secret = env.MARSHAL_WEBHOOK_SECRET;
    if (!secret || secret.length < 32) {
      return { valid: false, reason: 'Webhook secret not configured on server' };
    }

    if (
      !/^\d{10}$/.test(timestamp) ||
      Math.abs(Date.now() - Number(timestamp) * 1000) > 300_000 ||
      !/^[a-f0-9]{64}$/.test(signature) ||
      !/^[a-f0-9-]{36}$/.test(eventId)
    ) {
      return { valid: false, reason: 'Invalid signature envelope' };
    }

    const expected = createHmac('sha256', secret)
      .update(`${timestamp}.${eventId}.${rawBody}`)
      .digest('hex');

    const matches = timingSafeEqual(
      Buffer.from(expected, 'hex'),
      Buffer.from(signature, 'hex')
    );

    if (!matches) {
      return { valid: false, reason: 'Signature mismatch' };
    }

    return { valid: true };
  }

  static sha256(rawBody: string): string {
    return createHash('sha256').update(rawBody).digest('hex');
  }
}
