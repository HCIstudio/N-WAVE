import mongoose, { Schema, type Document } from "mongoose";

export interface IAssistantChat extends Document {
  workflowId: string;
  title: string;
  messages: { question: string; intent: "explain" | "debug" | "propose"; reply: Record<string, unknown> }[];
  createdAt: Date;
  updatedAt: Date;
}

const schema = new Schema<IAssistantChat>({
  workflowId: { type: String, required: true, index: true },
  title: { type: String, required: true },
  messages: [{
    question: { type: String, required: true },
    intent: { type: String, enum: ["explain", "debug", "propose"], required: true },
    reply: { type: Schema.Types.Mixed, required: true },
  }],
}, { timestamps: true });
schema.index({ updatedAt: -1 });

export default mongoose.model<IAssistantChat>("AssistantChat", schema);
