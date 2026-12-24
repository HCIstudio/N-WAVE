import type { Request, Response } from "express";
import mongoose from "mongoose";
import WorkflowModel from "../models/WorkflowModel";
import { getErrorMessage } from "../utils/errors";
import { isBuiltinWorkflowId } from "../workflows";
import {
  listProjectFiles,
  projectFilePath,
  removeProjectFile,
  removeProjectFiles,
  safeProjectPath,
  writeProjectFile,
} from "../workflows/projectFiles";

// The files of an imported project kept next to its workflow (see
// workflows/projectFiles.ts): listed, read and written one by one.

const workflowId = (req: Request, res: Response): string | null => {
  const id = typeof req.params.id === "string" ? req.params.id : "";
  if (mongoose.Types.ObjectId.isValid(id)) return id;
  res.status(400).json({ message: "Invalid workflow ID format" });
  return null;
};

/** The file's path from the route (`/:id/project-files/*path`). */
const filePath = (req: Request): string | null => {
  const raw = (req.params as Record<string, unknown>).path;
  const joined = Array.isArray(raw) ? raw.join("/") : typeof raw === "string" ? raw : "";
  return safeProjectPath(joined);
};

const exists = async (id: string): Promise<boolean> => Boolean(await WorkflowModel.exists({ _id: id }));

export const listWorkflowProjectFiles = (req: Request, res: Response): void => {
  // A built-in demo has none; asking is no mistake.
  if (typeof req.params.id === "string" && isBuiltinWorkflowId(req.params.id)) {
    res.json({ files: [], bytes: 0 });
    return;
  }
  const id = workflowId(req, res);
  if (!id) return;
  const files = listProjectFiles(id);
  res.json({ files, bytes: files.reduce((sum, file) => sum + file.bytes, 0) });
};

export const readWorkflowProjectFile = (req: Request, res: Response): void => {
  const id = workflowId(req, res);
  if (!id) return;
  const relative = filePath(req);
  const full = relative ? projectFilePath(id, relative) : null;
  if (!full) {
    res.status(404).json({ message: "No such file in the workflow's project" });
    return;
  }
  // The data folder is a hidden one (results/.nwave): the path is checked above.
  res.type("application/octet-stream").sendFile(full, { dotfiles: "allow" });
};

export const writeWorkflowProjectFile = async (req: Request, res: Response): Promise<void> => {
  const id = workflowId(req, res);
  if (!id) return;
  const relative = filePath(req);
  if (!relative) {
    res.status(400).json({ message: "Not a safe path in a project" });
    return;
  }
  if (!Buffer.isBuffer(req.body)) {
    res.status(400).json({ message: "Send the file's bytes as application/octet-stream" });
    return;
  }
  try {
    if (!(await exists(id))) {
      res.status(404).json({ message: "Workflow not found" });
      return;
    }
    writeProjectFile(id, relative, req.body);
    res.status(204).end();
  } catch (error: unknown) {
    res.status(400).json({ message: getErrorMessage(error) });
  }
};

export const deleteWorkflowProjectFile = (req: Request, res: Response): void => {
  const id = workflowId(req, res);
  if (!id) return;
  const relative = filePath(req);
  if (!relative || !removeProjectFile(id, relative)) {
    res.status(404).json({ message: "No such file in the workflow's project" });
    return;
  }
  res.status(204).end();
};

export const deleteWorkflowProjectFiles = (req: Request, res: Response): void => {
  const id = workflowId(req, res);
  if (!id) return;
  removeProjectFiles(id);
  res.status(204).end();
};
