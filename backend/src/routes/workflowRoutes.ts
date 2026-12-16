import express, { type Router } from "express";
import {
  saveWorkflow,
  getWorkflowById,
  getAllWorkflows,
  updateWorkflow,
  deleteWorkflow,
  duplicateWorkflow,
} from "../controllers/workflowController";
import {
  deleteWorkflowProjectFile,
  deleteWorkflowProjectFiles,
  listWorkflowProjectFiles,
  readWorkflowProjectFile,
  writeWorkflowProjectFile,
} from "../controllers/projectFilesController";
import { MAX_PROJECT_FILE_BYTES } from "../workflows/projectFiles";

const router: Router = express.Router();

// @route   POST /api/workflows
// @desc    Save a new workflow
// @access  Public (for now, can add auth later)
router.post("/", saveWorkflow);

// @route   GET /api/workflows
// @desc    Get all workflows
// @access  Public
router.get("/", getAllWorkflows);

// @route   GET /api/workflows/:id
// @desc    Get a specific workflow by its ID
// @access  Public
router.get("/:id", getWorkflowById);

// @route   POST /api/workflows/:id/duplicate
// @desc    Duplicate a workflow into an editable Mongo-backed record
router.post("/:id/duplicate", duplicateWorkflow);

// @route   PUT /api/workflows/:id
// @desc    Update an existing workflow
router.put("/:id", updateWorkflow);

// @route   DELETE /api/workflows/:id
// @desc    Delete a workflow
router.delete("/:id", deleteWorkflow);

// The files of an imported project that aren't nodes (lib/, bin/, assets/, …):
// the list, one file's bytes, writing one, removing one, and removing all.
router.get("/:id/project-files", listWorkflowProjectFiles);
router.get("/:id/project-files/*path", readWorkflowProjectFile);
router.put(
  "/:id/project-files/*path",
  express.raw({ type: "application/octet-stream", limit: MAX_PROJECT_FILE_BYTES }),
  writeWorkflowProjectFile
);
router.delete("/:id/project-files/*path", deleteWorkflowProjectFile);
router.delete("/:id/project-files", deleteWorkflowProjectFiles);

// We will add other routes like GET / etc. later

export default router;
