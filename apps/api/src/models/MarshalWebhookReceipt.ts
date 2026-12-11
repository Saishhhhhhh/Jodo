import mongoose, { Schema, Document } from 'mongoose';

export interface IMarshalWebhookReceipt extends Document {
  eventId: string;
  payloadHash: string;
  shipmentId: string;
  sequence: number;
  eventType?: string;
  rawBody: string;
  receivedAt: Date;
}

const marshalWebhookReceiptSchema = new Schema<IMarshalWebhookReceipt>(
  {
    eventId: { type: String, required: true, unique: true, index: true },
    payloadHash: { type: String, required: true },
    shipmentId: { type: String, required: true, index: true },
    sequence: { type: Number, required: true },
    eventType: { type: String },
    rawBody: { type: String, required: true },
    receivedAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

export const MarshalWebhookReceipt =
  mongoose.models.MarshalWebhookReceipt ||
  mongoose.model<IMarshalWebhookReceipt>('MarshalWebhookReceipt', marshalWebhookReceiptSchema);
