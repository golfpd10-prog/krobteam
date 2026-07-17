-- Milestone 4 (Marketing Manager Workflow): store Khaohom's Manager Analysis
-- and Manager Plan on the existing tasks row instead of introducing new
-- tables (docs/database/04-tasks-and-workflows.md keeps Workflow itself
-- table-less; this follows the same "additive column, not a new model"
-- pattern already used for sessions.memory/context).
-- Idempotent: safe to re-run.

ALTER TABLE tasks
  ADD COLUMN IF NOT EXISTS manager_analysis JSONB;

COMMENT ON COLUMN tasks.manager_analysis IS
  'Manager Analysis + Manager Plan produced by a Department Manager (currently: Marketing Manager Khaohom). Shape: { classification, complexity, executionPlan: { objective, deliverables, recommendedWorkflow, estimatedWorkerRoles }, managerNotes, managerId, managerName, analyzedAt }. Null until a Manager has analyzed the task.';
