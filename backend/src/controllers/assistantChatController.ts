import type { Request, Response } from "express";
import mongoose from "mongoose";
import { z } from "zod";
import AssistantChatModel from "../models/AssistantChatModel";
import WorkflowModel from "../models/WorkflowModel";
import { isBuiltinWorkflowId } from "../workflows";
import { parseBody } from "../validation/validate";

const turnSchema = z.object({
  question: z.string().trim().min(1).max(2000),
  intent: z.enum(["explain", "debug", "propose"]),
  reply: z.object({
    explanation: z.string().max(20000),
    confidence: z.enum(["low", "medium", "high"]),
    citations: z.array(z.object({ id: z.string(), note: z.string() })).max(100),
    rationale: z.string().optional(),
    proposal: z.object({ summary: z.string(), operations: z.array(z.record(z.unknown())) }).optional(),
    promptVersion: z.string(),
    sources: z.array(z.object({ id: z.string(), url: z.string() })).optional(),
  }).strict(),
}).strict();
const createSchema = turnSchema.extend({
  workflowId: z.string().min(1).max(200),
  title: z.string().trim().min(1).max(120),
});

const workflowExists = async (id: string): Promise<boolean> =>
  isBuiltinWorkflowId(id) || (mongoose.Types.ObjectId.isValid(id) && Boolean(await WorkflowModel.exists({ _id: id })));
const validChatId = (id: string | undefined, res: Response): id is string => {
  if (id && mongoose.Types.ObjectId.isValid(id)) return true;
  res.status(400).json({ message: "Invalid chat ID" });
  return false;
};

export const listAssistantChats = async (_req: Request, res: Response): Promise<void> => {
  try {
    const chats = await AssistantChatModel.find({}).sort({ updatedAt: -1 }).lean();
    const ids = [...new Set(chats.map((chat) => chat.workflowId).filter((id) => !isBuiltinWorkflowId(id) && mongoose.Types.ObjectId.isValid(id)))];
    const existing = new Set((await WorkflowModel.find({ _id: { $in: ids } }).select("_id").lean()).map((workflow) => String(workflow._id)));
    res.json(chats.map((chat) => ({ ...chat, _id: String(chat._id), archived: !isBuiltinWorkflowId(chat.workflowId) && !existing.has(chat.workflowId) })));
  } catch (error) {
    console.error("Error listing assistant chats:", error);
    res.status(500).json({ message: "Could not list assistant chats" });
  }
};

export const createAssistantChat = async (req: Request, res: Response): Promise<void> => {
  const body = parseBody(createSchema, req, res);
  if (!body) return;
  try {
    if (!await workflowExists(body.workflowId)) { res.status(404).json({ message: "Workflow not found" }); return; }
    const chat = await AssistantChatModel.create({ workflowId: body.workflowId, title: body.title,
      messages: [{ question: body.question, intent: body.intent, reply: body.reply }] });
    res.status(201).json({ ...chat.toObject(), _id: String(chat._id), archived: false });
  } catch (error) {
    console.error("Error creating assistant chat:", error);
    res.status(500).json({ message: "Could not save assistant chat" });
  }
};

export const addAssistantChatTurn = async (req: Request, res: Response): Promise<void> => {
  if (!validChatId(req.params.id, res)) return;
  const body = parseBody(turnSchema, req, res);
  if (!body) return;
  try {
    const chat = await AssistantChatModel.findById(req.params.id);
    if (!chat) { res.status(404).json({ message: "Chat not found" }); return; }
    if (!await workflowExists(chat.workflowId)) { res.status(409).json({ message: "This chat is archived" }); return; }
    chat.messages.push(body);
    await chat.save();
    res.json({ ...chat.toObject(), _id: String(chat._id), archived: false });
  } catch (error) {
    console.error("Error saving assistant chat turn:", error);
    res.status(500).json({ message: "Could not save assistant chat turn" });
  }
};

export const deleteAssistantChat = async (req: Request, res: Response): Promise<void> => {
  if (!validChatId(req.params.id, res)) return;
  try {
    if (!await AssistantChatModel.findByIdAndDelete(req.params.id)) { res.status(404).json({ message: "Chat not found" }); return; }
    res.status(204).end();
  } catch (error) {
    console.error("Error deleting assistant chat:", error);
    res.status(500).json({ message: "Could not delete assistant chat" });
  }
};
