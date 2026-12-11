import mongoose, { Schema, Document } from 'mongoose';

export interface IMarshalShipmentLine {
  externalLineId: string;
  sku: string;
  quantity: number;
  cartonsPerUnit?: Array<{
    lengthCm: number;
    widthCm: number;
    heightCm: number;
    weightKg: number;
  }>;
}

export interface IMarshalShipment extends Document {
  tenantId: mongoose.Types.ObjectId;
  storeId: mongoose.Types.ObjectId;
  orderId: mongoose.Types.ObjectId;
  externalOrderId: string;
  externalFulfillmentId: string;
  marshalFulfillmentId: string;
  warehouseId: string;
  mode: 'PTL' | 'Rail' | 'FTL';
  phase: string;
  jodoStatusCode?: number;
  jodoStatusLabel?: string;
  version: number;
  quoteAmountPaise?: number;
  appointmentWindowStart?: Date;
  appointmentWindowEnd?: Date;
  lastSequence: number;
  lastEventId?: string;
  lastEventAt?: Date;
  lines: IMarshalShipmentLine[];
  rawSnapshot?: Record<string, unknown>;
  createdAt: Date;
  updatedAt: Date;
}

const cartonSchema = new Schema(
  {
    lengthCm: { type: Number, required: true },
    widthCm: { type: Number, required: true },
    heightCm: { type: Number, required: true },
    weightKg: { type: Number, required: true },
  },
  { _id: false }
);

const lineSchema = new Schema<IMarshalShipmentLine>(
  {
    externalLineId: { type: String, required: true },
    sku: { type: String, required: true },
    quantity: { type: Number, required: true, min: 1 },
    cartonsPerUnit: [cartonSchema],
  },
  { _id: false }
);

const marshalShipmentSchema = new Schema<IMarshalShipment>(
  {
    tenantId: { type: Schema.Types.ObjectId, ref: 'Tenant', required: true, index: true },
    storeId: { type: Schema.Types.ObjectId, ref: 'Store', required: true, index: true },
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    externalOrderId: { type: String, required: true, index: true },
    externalFulfillmentId: { type: String, required: true, unique: true },
    marshalFulfillmentId: { type: String, required: true, unique: true, index: true },
    warehouseId: { type: String, required: true },
    mode: { type: String, enum: ['PTL', 'Rail', 'FTL'], default: 'PTL' },
    phase: { type: String, default: 'created' },
    jodoStatusCode: { type: Number },
    jodoStatusLabel: { type: String },
    version: { type: Number, default: 1 },
    quoteAmountPaise: { type: Number },
    appointmentWindowStart: { type: Date },
    appointmentWindowEnd: { type: Date },
    lastSequence: { type: Number, default: 0 },
    lastEventId: { type: String },
    lastEventAt: { type: Date },
    lines: [lineSchema],
    rawSnapshot: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
);

export const MarshalShipment =
  mongoose.models.MarshalShipment ||
  mongoose.model<IMarshalShipment>('MarshalShipment', marshalShipmentSchema);
