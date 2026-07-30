"use client";

import { useCallback, useEffect, useState } from "react";

type DashboardData = {
  totalTenants: number;
  totalCustomers: number;
  totalConversations: number;
  totalKnowledgeBases: number;
};

const quickActions = [
  {
    title: "Manage Tenants",
    detail: "จัดการบริษัทและลูกค้า",
    icon: "🏢",
    href: "/tenants",
  },
  {
    title: "View Customers",
    detail: "ตรวจสอบข้อมูลลูกค้า",
    icon: "🧑‍💼",
    href: "/customers",
  },
  {
    title: "View Conversations",
    detail: "ตรวจสอบบทสนทนาทั้งหมด",
    icon: "💬",
    href: "/conversations",
  },
  {
    title: "Manage Knowledge",
    detail: "จัดการฐานความรู้ของ AI",
    icon: "📚",
    href: "/knowledge-bases",
  },
];

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-US").format(value);
}

export default function Dashboard() {
  const [dashboardData, setDashboardData] =
    useState<DashboardData | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    let isCancelled = false;

    async function loadUser() {
      try {
        const response = await fetch("/api/auth/me", {
          cache: "no-store",
        });

        if (!response.ok || isCancelled) {
          return;
        }

        const body = (await response.json()) as {
          user: { email: string } | null;
        };

        if (!isCancelled) {
          setUserEmail(body.user?.email ?? null);
        }
      } catch {
        // Greeting personalization is a convenience -- a failed fetch
        // shouldn't block the rest of the dashboard from rendering.
      }
    }

    void loadUser();

    return () => {
      isCancelled = true;
    };
  }, []);

  const loadDashboard = useCallback(async () => {
    try {
      setIsLoading(true);
      setErrorMessage("");

      const response = await fetch("/api/dashboard", {
        method: "GET",
        cache: "no-store",
      });

      if (!response.ok) {
        throw new Error(`Dashboard API returned ${response.status}`);
      }

      const data = (await response.json()) as DashboardData;

      setDashboardData({
        totalTenants: Number(data.totalTenants ?? 0),
        totalCustomers: Number(data.totalCustomers ?? 0),
        totalConversations: Number(data.totalConversations ?? 0),
        totalKnowledgeBases: Number(data.totalKnowledgeBases ?? 0),
      });
    } catch (error) {
      console.error("Failed to load dashboard:", error);
      setErrorMessage("ไม่สามารถโหลดข้อมูล Dashboard ได้");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(() => {
      void loadDashboard();
    });
  }, [loadDashboard]);

  const stats = [
    {
      title: "Tenants",
      value: dashboardData
        ? formatNumber(dashboardData.totalTenants)
        : "—",
      detail: "บริษัทในระบบ",
      icon: "🏢",
      tone: "green",
    },
    {
      title: "Customers",
      value: dashboardData
        ? formatNumber(dashboardData.totalCustomers)
        : "—",
      detail: "ลูกค้าไม่ซ้ำในระบบ",
      icon: "🧑‍💼",
      tone: "blue",
    },
    {
      title: "Conversations",
      value: dashboardData
        ? formatNumber(dashboardData.totalConversations)
        : "—",
      detail: "ข้อความที่บันทึกแล้ว",
      icon: "💬",
      tone: "purple",
    },
    {
      title: "Knowledge Bases",
      value: dashboardData
        ? formatNumber(dashboardData.totalKnowledgeBases)
        : "—",
      detail: "ฐานความรู้ในระบบ",
      icon: "📚",
      tone: "yellow",
    },
  ];

  return (
    <main className="dashboard-page">
      <section className="hero-panel pixel-panel">
        <div>
          <p className="eyebrow">ADMIN COMMAND CENTER</p>
          <h1>ยินดีต้อนรับกลับมา{userEmail ? ` ${userEmail}` : ""}!</h1>
          <p className="hero-description">
            ภาพรวมข้อมูลจริงจากระบบและ PostgreSQL
            สำหรับตรวจสอบการทำงานของระบบลูกค้าอัตโนมัติ
          </p>
        </div>

        <div className="hero-character" aria-hidden="true">
          <div className="character-glow" />
          <div className="goblin-avatar">👾</div>
          <div className="online-badge">
            <span className="status-dot status-online" />
            DATABASE ONLINE
          </div>
        </div>
      </section>

      {errorMessage ? (
        <section className="pixel-panel section-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">SYSTEM ERROR</p>
              <h2>{errorMessage}</h2>
            </div>

            <button
              className="pixel-button"
              type="button"
              onClick={() => void loadDashboard()}
            >
              RETRY
            </button>
          </div>
        </section>
      ) : null}

      <section className="stats-grid" aria-label="Dashboard statistics">
        {stats.map((stat) => (
          <article
            className={`stat-card pixel-panel stat-${stat.tone}`}
            key={stat.title}
          >
            <div className="stat-header">
              <span className="stat-title">{stat.title}</span>

              <span className="stat-icon" aria-hidden="true">
                {stat.icon}
              </span>
            </div>

            <strong className="stat-value">
              {isLoading ? "..." : stat.value}
            </strong>

            <span className="stat-detail">
              {isLoading ? "กำลังโหลดข้อมูล..." : stat.detail}
            </span>
          </article>
        ))}
      </section>

      <section className="dashboard-grid">
        <div className="pixel-panel section-panel employees-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">DATABASE OVERVIEW</p>
              <h2>ภาพรวมระบบ</h2>
            </div>

            <button
              className="text-button"
              type="button"
              onClick={() => void loadDashboard()}
              disabled={isLoading}
            >
              {isLoading ? "กำลังโหลด..." : "รีเฟรชข้อมูล"}
            </button>
          </div>

          <div className="employee-grid">
            <article className="employee-card">
              <div className="employee-avatar avatar-green">🏢</div>

              <div className="employee-info">
                <div className="employee-title-row">
                  <div>
                    <h3>Tenant Management</h3>
                    <p>บริษัทที่เชื่อมต่อกับระบบ</p>
                  </div>

                  <span className="employee-status">
                    <span className="status-dot status-online" />
                    Active
                  </span>
                </div>

                <div className="employee-progress">
                  <div className="progress-label">
                    <span>Total tenants</span>
                    <strong>
                      {dashboardData
                        ? formatNumber(dashboardData.totalTenants)
                        : "—"}
                    </strong>
                  </div>

                  <div className="progress-track">
                    <span style={{ width: "100%" }} />
                  </div>
                </div>
              </div>
            </article>

            <article className="employee-card">
              <div className="employee-avatar avatar-blue">🧑‍💼</div>

              <div className="employee-info">
                <div className="employee-title-row">
                  <div>
                    <h3>Customer Memory</h3>
                    <p>ลูกค้าที่มี Session อยู่ในระบบ</p>
                  </div>

                  <span className="employee-status">
                    <span className="status-dot status-online" />
                    Active
                  </span>
                </div>

                <div className="employee-progress">
                  <div className="progress-label">
                    <span>Total customers</span>
                    <strong>
                      {dashboardData
                        ? formatNumber(dashboardData.totalCustomers)
                        : "—"}
                    </strong>
                  </div>

                  <div className="progress-track">
                    <span style={{ width: "100%" }} />
                  </div>
                </div>
              </div>
            </article>

            <article className="employee-card">
              <div className="employee-avatar avatar-purple">💬</div>

              <div className="employee-info">
                <div className="employee-title-row">
                  <div>
                    <h3>Conversation Logs</h3>
                    <p>ข้อความจริงที่บันทึกใน PostgreSQL</p>
                  </div>

                  <span className="employee-status">
                    <span className="status-dot status-online" />
                    Active
                  </span>
                </div>

                <div className="employee-progress">
                  <div className="progress-label">
                    <span>Total messages</span>
                    <strong>
                      {dashboardData
                        ? formatNumber(dashboardData.totalConversations)
                        : "—"}
                    </strong>
                  </div>

                  <div className="progress-track">
                    <span style={{ width: "100%" }} />
                  </div>
                </div>
              </div>
            </article>

            <article className="employee-card">
              <div className="employee-avatar avatar-pink">📚</div>

              <div className="employee-info">
                <div className="employee-title-row">
                  <div>
                    <h3>Knowledge System</h3>
                    <p>ฐานความรู้สำหรับ AI Customer Support</p>
                  </div>

                  <span className="employee-status">
                    <span className="status-dot status-online" />
                    Active
                  </span>
                </div>

                <div className="employee-progress">
                  <div className="progress-label">
                    <span>Total knowledge bases</span>
                    <strong>
                      {dashboardData
                        ? formatNumber(dashboardData.totalKnowledgeBases)
                        : "—"}
                    </strong>
                  </div>

                  <div className="progress-track">
                    <span style={{ width: "100%" }} />
                  </div>
                </div>
              </div>
            </article>
          </div>
        </div>

        <aside className="pixel-panel section-panel quick-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">CONTROL PANEL</p>
              <h2>คำสั่งด่วน</h2>
            </div>
          </div>

          <div className="quick-action-list">
            {quickActions.map((action) => (
              <a
                className="quick-action"
                href={action.href}
                key={action.title}
              >
                <span className="quick-action-icon">{action.icon}</span>

                <span>
                  <strong>{action.title}</strong>
                  <small>{action.detail}</small>
                </span>

                <span className="quick-arrow">›</span>
              </a>
            ))}
          </div>
        </aside>
      </section>
    </main>
  );
}