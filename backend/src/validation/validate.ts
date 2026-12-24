import type { Request, Response } from "express";
import type { ZodError, ZodType } from "zod";

/** An issue's message; for a refused record key (a file name, a parameter name), what is wrong with the key. */
const issueMessage = (issue: ZodError["issues"][number]): string =>
  (issue.code === "invalid_key" && issue.issues[0]?.message) || issue.message;

/** Flatten zod issues into `path: message` strings for the API response. */
export const formatZodIssues = (error: ZodError): string[] =>
  error.issues.map((issue) =>
    issue.path.length > 0
      ? `${issue.path.join(".")}: ${issueMessage(issue)}`
      : issueMessage(issue)
  );

/**
 * Validate `req.body` against a schema. On failure, sends a 400 response and
 * returns null, so callers can `if (!body) return;`.
 */
export const parseBody = <T>(
  schema: ZodType<T>,
  req: Request,
  res: Response
): T | null => {
  const result = schema.safeParse(req.body ?? {});
  if (result.success) return result.data;

  res.status(400).json({
    message: "Invalid request body",
    // `error` keeps the single-message field the API has always returned.
    error: result.error.issues[0] ? issueMessage(result.error.issues[0]) : "Invalid request body",
    details: formatZodIssues(result.error),
  });
  return null;
};
