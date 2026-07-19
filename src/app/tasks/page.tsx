import Link from "next/link";

import MainLayout from "@/components/layout/MainLayout";
import TaskStatusBadge, {
  type TaskStatus,
} from "@/components/tasks/TaskStatusBadge";
import PageHeader from "@/components/ui/PageHeader";
import StatCard from "@/components/ui/StatCard";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

type Task = {
  id: number;
  title: string;
  status: TaskStatus;
  source: "secretary_mali" | "manual";
  tenant_name: string;
  manager_name: string | null;
  created_at: string;
};

async function getTasks(): Promise<Task[]> {
  const result = await db.query<Task>(`
    SELECT
      tasks.id,
      tasks.title,
      tasks.status,
      tasks.source,
      tenants.tenant_name,
      managers.name AS manager_name,
      tasks.created_at
    FROM tasks
    JOIN tenants ON tenants.id = tasks.tenant_id
    LEFT JOIN managers ON managers.id = tasks.manager_id
    ORDER BY tasks.created_at DESC;
  `);

  return result.rows;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("th-TH", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Bangkok",
  }).format(new Date(value));
}

export default async function TasksPage() {
  const tasks = await getTasks();

  const totalTasks = tasks.length;

  const openTasks = tasks.filter(
    (task) => task.status === "open",
  ).length;

  const inProgressTasks = tasks.filter(
    (task) => task.status === "in_progress",
  ).length;

  return (
    <MainLayout>
      <div className="min-h-full bg-slate-100 px-6 py-8 lg:px-8">
        <div className="mx-auto max-w-7xl">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <PageHeader
              eyebrow="Task Engine"
              title="Tasks"
              description="งานที่ร่างโดยมะลิหรือสร้างด้วยตนเอง"
            />

            <Link
              href="/tasks/new"
              className="inline-flex min-h-11 items-center justify-center rounded-xl bg-emerald-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-700"
            >
              + New Task
            </Link>
          </div>

          <section className="mt-6 grid gap-4 sm:grid-cols-3">
            <StatCard label="Total Tasks" value={totalTasks} />

            <StatCard
              label="Open"
              value={openTasks}
              tone="success"
            />

            <StatCard
              label="In Progress"
              value={inProgressTasks}
            />
          </section>

          <section className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="border-b border-slate-200 px-6 py-5">
              <h2 className="text-lg font-bold text-slate-950">
                Task List
              </h2>

              <p className="mt-1 text-sm text-slate-600">
                รายการงานทั้งหมดในระบบ
              </p>
            </div>

            {tasks.length === 0 ? (
              <div className="px-6 py-16 text-center">
                <p className="text-sm font-medium text-slate-600">
                  No tasks found
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="min-w-full divide-y divide-slate-200">
                  <thead className="bg-slate-100">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Title
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Tenant
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Status
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Manager
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Source
                      </th>

                      <th className="px-6 py-3 text-left text-xs font-bold uppercase tracking-wider text-slate-700">
                        Created
                      </th>
                    </tr>
                  </thead>

                  <tbody className="divide-y divide-slate-200 bg-white">
                    {tasks.map((task) => (
                      <tr
                        key={task.id}
                        className="transition-colors hover:bg-emerald-50/50"
                      >
                        <td className="px-6 py-4">
                          <Link
                            href={`/tasks/${task.id}`}
                            prefetch={false}
                            className="text-sm font-bold text-slate-950 hover:text-emerald-700"
                          >
                            {task.title}
                          </Link>
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {task.tenant_name}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4">
                          <TaskStatusBadge status={task.status} />
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-800">
                          {task.manager_name ?? "Unassigned"}
                        </td>

                        <td className="whitespace-nowrap px-6 py-4">
                          <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold uppercase text-slate-700">
                            {task.source === "secretary_mali"
                              ? "Mali"
                              : "Manual"}
                          </span>
                        </td>

                        <td className="whitespace-nowrap px-6 py-4 text-sm font-semibold text-slate-700">
                          {formatDate(task.created_at)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      </div>
    </MainLayout>
  );
}
