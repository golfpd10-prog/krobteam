-- Milestone 4 (Marketing Manager Workflow): documents the reshaped
-- tasks.manager_analysis payload -- Manager Analysis + Execution Plan (Task
-- Breakdown), matching the Milestone 4 output contract. No column/type
-- change -- JSONB was already flexible enough (docs/database/04-tasks-and-workflows.md).
-- Idempotent: safe to re-run.

COMMENT ON COLUMN tasks.manager_analysis IS
  'Manager Analysis + Execution Plan produced by a Department Manager (currently: Marketing Manager Khaohom). Shape: { managerAnalysis: { objective, goal, targetAudience, complexity, reasoning }, executionPlan: [{ step, title, purpose }], managerId, managerName, analyzedAt }. executionPlan describes required work only -- no Employee/Worker is assigned. Null until a Manager has analyzed the task.';
