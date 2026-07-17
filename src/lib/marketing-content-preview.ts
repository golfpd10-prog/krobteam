import type { ContentStrategistStrategyBrief } from "@/lib/content-strategist";
import type { StoredMarketingWorkflowStep } from "@/lib/marketing-workflow-store";

export function getLatestCompletedStepOutput<T>(
  steps: StoredMarketingWorkflowStep[],
  employeeKey: string,
): { employeeName: string; output: T } | null {
  const completedSteps = steps.filter(
    (step) =>
      step.status === "completed" &&
      step.employeeKey === employeeKey &&
      typeof step.outputJson === "object" &&
      step.outputJson !== null,
  );

  const latest = completedSteps[completedSteps.length - 1];

  if (!latest) {
    return null;
  }

  const wrapped = latest.outputJson as { output?: T };

  if (!wrapped.output) {
    return null;
  }

  return { employeeName: latest.employeeName, output: wrapped.output };
}

export function getStrategyBrief(
  steps: StoredMarketingWorkflowStep[],
): ContentStrategistStrategyBrief | null {
  const completedSteps = steps.filter(
    (step) =>
      step.status === "completed" &&
      step.employeeKey === "content_strategist" &&
      typeof step.outputJson === "object" &&
      step.outputJson !== null,
  );

  const latest = completedSteps[completedSteps.length - 1];

  if (!latest) {
    return null;
  }

  const result = latest.outputJson as {
    strategyBrief?: ContentStrategistStrategyBrief;
  };

  return result.strategyBrief ?? null;
}
