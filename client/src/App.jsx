import { useState, useEffect, useCallback, useMemo } from "react";
import axios from "axios";
import { supabase } from "./lib/supabase";
import TaskList from "./components/TaskList";
import TaskForm from "./components/TaskForm";
import Schedule from "./components/Schedule";
import SavedSchedules from "./components/SavedSchedules";
import EditTaskPanel from "./components/EditTaskPanel";
import Calendar from "./components/Calendar";
import NavBar from "./components/NavBar";
import Notes from "./components/Notes";
import ReminderSettings from "./components/ReminderSettings";
import { disablePush } from "./lib/push";
import AuthPage from "./components/AuthPage";
import "./App.css";

const API = import.meta.env.VITE_API_URL || "http://localhost:3001/api";

function toLocalDateStr(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const DEMO_TOKEN_KEY = "adhdone-demo-token";

// Message for a failed AI request; the demo's daily limit has its own text
function aiError(err, offlineText, fallback) {
  if (err.offline) return offlineText;
  if (err.response?.data?.code === "demo_ai_limit") return err.response.data.error;
  return fallback;
}

function App() {
  const [authSession, setAuthSession] = useState(undefined); // undefined = loading, null = logged out
  // Demo visitors get a token from our server instead of a Supabase session
  const [demoToken, setDemoToken] = useState(() => localStorage.getItem(DEMO_TOKEN_KEY));
  const session = useMemo(() => {
    if (authSession) return authSession;
    if (demoToken) return { access_token: demoToken, demo: true };
    return authSession;
  }, [authSession, demoToken]);
  const isDemo = !!session?.demo;
  // A tapped reminder opens the app at /?tab=schedule
  const [activeTab, setActiveTab] = useState(() => {
    const tab = new URLSearchParams(window.location.search).get("tab");
    return ["tasks", "schedule", "done", "calendar", "notes"].includes(tab) ? tab : "tasks";
  });
  const [showReminders, setShowReminders] = useState(false);
  const [tasks, setTasks] = useState([]);
  const [planFixed, setPlanFixed] = useState([]);
  const [planFlexible, setPlanFlexible] = useState([]);
  const [planDate, setPlanDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d.toISOString().split("T")[0];
  });
  const [currentMood, setCurrentMood] = useState("");
  const [schedule, setSchedule] = useState([]);
  const [savedSchedules, setSavedSchedules] = useState([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [editingTask, setEditingTask] = useState(null);
  const [adjusting, setAdjusting] = useState(false);
  const [monthSchedules, setMonthSchedules] = useState([]);
  const [isOnline, setIsOnline] = useState(navigator.onLine);
  const [pendingApproval, setPendingApproval] = useState(false);

  // Track connectivity so we can tell the user when they are seeing saved data
  useEffect(() => {
    const goOnline = () => setIsOnline(true);
    const goOffline = () => setIsOnline(false);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  // Sign out and delete the offline copy of this user's data from the device
  const handleSignOut = async () => {
    if (session?.demo) {
      exitDemo();
    } else {
      // Stop this device's reminders first, while the request is still signed in
      try { await disablePush(API); } catch { /* offline or never enabled */ }
      await supabase.auth.signOut();
    }
    setPendingApproval(false);
    if ("caches" in window) await caches.delete("api-cache");
  };

  const startDemo = (token) => {
    localStorage.setItem(DEMO_TOKEN_KEY, token);
    setDemoToken(token);
  };

  const exitDemo = () => {
    localStorage.removeItem(DEMO_TOKEN_KEY);
    setDemoToken(null);
    setTasks([]);
    setSavedSchedules([]);
    setSchedule([]);
    setPlanFixed([]);
    setPlanFlexible([]);
    setActiveTab("tasks");
  };

  // Listen for auth state changes
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setAuthSession(session);
    });
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setAuthSession(session);
    });
    return () => subscription.unsubscribe();
  }, []);

  // Attach Bearer token to every axios request
  useEffect(() => {
    if (!session) return;
    const interceptor = axios.interceptors.request.use((config) => {
      // Offline, only reads can be answered (from the saved copy); stop writes here
      if (!navigator.onLine && config.method !== "get") {
        const offlineError = new Error("offline");
        offlineError.offline = true;
        return Promise.reject(offlineError);
      }
      config.headers.Authorization = `Bearer ${session.access_token}`;
      return config;
    });
    // The server answers 403 "pending_approval" until the owner approves this account
    const responseInterceptor = axios.interceptors.response.use(
      (res) => res,
      (err) => {
        if (err.response?.status === 403 && err.response.data?.code === "pending_approval") {
          setPendingApproval(true);
        }
        // The demo token expired, or the demo was turned off: back to the login page
        if (err.response?.status === 401 && session.demo) {
          localStorage.removeItem(DEMO_TOKEN_KEY);
          setDemoToken(null);
        }
        return Promise.reject(err);
      }
    );
    return () => {
      axios.interceptors.request.eject(interceptor);
      axios.interceptors.response.eject(responseInterceptor);
    };
  }, [session]);

  // Load initial data once logged in
  useEffect(() => {
    if (!session) return;
    axios.get(`${API}/tasks`).then((res) => setTasks(res.data));
    const d = new Date();
    d.setDate(d.getDate() + 1);
    const tomorrow = d.toISOString().split("T")[0];
    axios.get(`${API}/tasks/for-date?date=${tomorrow}`).then((res) => setPlanFixed(res.data));
    axios.get(`${API}/schedules/for-date?date=${tomorrow}`).then((res) => setSavedSchedules(res.data));
  }, [session]);

  async function addTask(taskData) {
    const res = await axios.post(`${API}/tasks`, taskData);
    setTasks((prev) => [...prev, res.data]);
    if (taskData.task_type === "fixed") {
      fetchFixedForDate(planDate);
    }
  }

  async function updateTask(id, changes) {
    const res = await axios.patch(`${API}/tasks/${id}`, changes);
    const updated = res.data;
    setTasks((prev) => prev.map((t) => (t.id === id ? updated : t)));

    if (changes.status === "done" && updated.parent_id) {
      const siblings = tasks.filter(
        (t) => t.parent_id === updated.parent_id && t.id !== id
      );
      const allDone = siblings.every((s) => s.status === "done");
      if (allDone) {
        const parentRes = await axios.patch(`${API}/tasks/${updated.parent_id}`, { status: "done" });
        setTasks((prev) => prev.map((t) => (t.id === updated.parent_id ? parentRes.data : t)));
      }
    }
  }

  async function deleteTask(id) {
    await axios.delete(`${API}/tasks/${id}`);
    setTasks((prev) => prev.filter((t) => t.id !== id && t.parent_id !== id));
    setPlanFixed((prev) => prev.filter((t) => t.id !== id));
  }

  async function skipDay(task) {
    // The morning part of an overnight task belongs to the night that started
    // the day before, so skipping it skips that night (both parts).
    let date = planDate;
    if (task.overnight === "continues") {
      const d = new Date(planDate + "T12:00:00");
      d.setDate(d.getDate() - 1);
      date = toLocalDateStr(d);
    }
    const res = await axios.post(`${API}/tasks/${task.id}/skip`, { date });
    setTasks((prev) => prev.map((t) => (t.id === task.id ? res.data : t)));
    setPlanFixed((prev) =>
      prev.filter((t) => !(t.id === task.id && t.overnight === task.overnight))
    );
  }

  async function aiBreakdown(taskId) {
    try {
      const res = await axios.post(`${API}/tasks/${taskId}/breakdown`);
      setTasks((prev) => [
        ...prev.filter((t) => t.parent_id !== taskId),
        ...res.data,
      ]);
    } catch (err) {
      alert(aiError(err,
        "You're offline. Connect to the internet to break down tasks.",
        "Couldn't break down the task. Please try again."));
    }
  }

  async function saveTaskEdits(id, changes) {
    const res = await axios.patch(`${API}/tasks/${id}`, changes);
    setTasks((prev) => prev.map((t) => (t.id === id ? res.data : t)));
    setEditingTask((prev) => (prev?.id === id ? res.data : prev));
  }

  async function addSubtask(parentId, subtaskData) {
    const res = await axios.post(`${API}/tasks/${parentId}/subtask`, subtaskData);
    setTasks((prev) => [...prev, res.data]);
  }

  async function deleteSubtask(id) {
    await axios.delete(`${API}/tasks/${id}`);
    setTasks((prev) => prev.filter((t) => t.id !== id));
  }

  async function fetchFixedForDate(date) {
    const res = await axios.get(`${API}/tasks/for-date?date=${date}`);
    setPlanFixed(res.data);
  }

  async function fetchSchedulesForDate(date) {
    const res = await axios.get(`${API}/schedules/for-date?date=${date}`);
    setSavedSchedules(res.data);
  }

  async function handlePlanDateChange(date) {
    setPlanDate(date);
    await Promise.all([fetchFixedForDate(date), fetchSchedulesForDate(date)]);
  }

  function handlePlanDay(flexibleTasks) {
    setError("");
    if (flexibleTasks.length === 0) {
      // No flexible tasks picked: build the schedule straight from that day's
      // fixed tasks (no AI needed), so it can still be saved and get reminders
      if (planFixed.length === 0) {
        alert("Pick at least one task to plan, or add a fixed task for that day.");
        return;
      }
      const blocks = [...planFixed]
        .sort((a, b) => (a.start_time > b.start_time ? 1 : -1))
        .map((t) => ({
          title: t.title,
          start_time: t.start_time.slice(0, 5),
          end_time: t.end_time.slice(0, 5),
          type: "fixed",
          tip: "",
          done: false,
        }));
      setPlanFlexible([]);
      setCurrentMood("");
      setSchedule(blocks);
      setActiveTab("schedule");
      return;
    }
    setPlanFlexible(flexibleTasks);
    setSchedule([]);
    setActiveTab("schedule");
  }

  async function handleSubmit({ mood, dayStart, dayEnd, moodNote, requests }) {
    setCurrentMood(mood);
    setLoading(true);
    setError("");
    setSchedule([]);
    try {
      const res = await axios.post(`${API}/breakdown`, {
        fixedTasks: planFixed.map((t) => ({
          title: t.title, notes: t.notes,
          start_time: t.start_time, end_time: t.end_time, overnight: t.overnight,
        })),
        flexibleTasks: planFlexible.map((t) => ({ title: t.title, notes: t.notes })),
        mood, moodNote, requests, dayStart, dayEnd,
      });
      setSchedule(res.data.schedule);
    } catch (err) {
      setError(aiError(err,
        "You're offline. Connect to the internet to build a schedule.",
        "Something went wrong building your schedule. Please try again."));
    } finally {
      setLoading(false);
    }
  }

  async function saveSchedule() {
    setSaving(true);
    try {
      const res = await axios.post(`${API}/schedules`, {
        date: planDate, mood: currentMood, blocks: schedule,
      });
      setSavedSchedules((prev) => [res.data, ...prev]);
      setSchedule([]);
      setPlanFlexible([]);
    } finally {
      setSaving(false);
    }
  }

  async function handleViewDate(date) {
    setPlanDate(date);
    await fetchSchedulesForDate(date);
    setActiveTab("schedule");
  }

  async function deleteSchedule(id) {
    await axios.delete(`${API}/schedules/${id}`);
    setSavedSchedules((prev) => prev.filter((s) => s.id !== id));
  }

  function handleUnsavedBlocksChange(updatedBlocks) {
    setSchedule(updatedBlocks);
  }

  async function handleSavedBlocksChange(scheduleId, updatedBlocks) {
    await axios.patch(`${API}/schedules/${scheduleId}`, { blocks: updatedBlocks });
    setSavedSchedules((prev) =>
      prev.map((s) => (s.id === scheduleId ? { ...s, blocks: updatedBlocks } : s))
    );
  }

  const fetchMonthSchedules = useCallback(async (year, month) => {
    const res = await axios.get(`${API}/schedules/month?year=${year}&month=${month}`);
    setMonthSchedules(res.data);
  }, []);

  async function handleAiAdjust(scheduleId, instruction, currentBlocks) {
    setAdjusting(true);
    try {
      const res = await axios.post(`${API}/schedules/${scheduleId}/adjust`, {
        instruction, blocks: currentBlocks,
      });
      setSavedSchedules((prev) =>
        prev.map((s) => (s.id === scheduleId ? { ...s, blocks: res.data.blocks } : s))
      );
    } catch (err) {
      alert(aiError(err,
        "You're offline. Connect to the internet to adjust the schedule.",
        "Failed to adjust schedule. Try again."));
    } finally {
      setAdjusting(false);
    }
  }

  async function handleUnsavedAiAdjust(instruction) {
    setAdjusting(true);
    try {
      const res = await axios.post(`${API}/schedules/adjust`, {
        instruction, blocks: schedule,
      });
      setSchedule(res.data.blocks);
    } catch (err) {
      alert(aiError(err,
        "You're offline. Connect to the internet to adjust the schedule.",
        "Failed to adjust schedule. Try again."));
    } finally {
      setAdjusting(false);
    }
  }

  async function handleCalendarPlanDate(date) {
    setPlanDate(date);
    await Promise.all([fetchFixedForDate(date), fetchSchedulesForDate(date)]);
    setActiveTab("tasks");
  }

  const editingSubtasks = editingTask
    ? tasks.filter((t) => t.parent_id === editingTask.id)
    : [];

  const doneTasks = tasks.filter((t) => t.status === "done" && !t.parent_id);
  const inPlanningMode = planFlexible.length > 0 || schedule.length > 0;

  // Still determining auth state
  if (session === undefined) {
    return <div className="auth-loading">Loading…</div>;
  }

  // Not logged in
  if (!session) {
    return <AuthPage api={API} onDemo={startDemo} />;
  }

  // Logged in, but the owner hasn't approved this account yet
  if (pendingApproval) {
    return (
      <div className="auth-page">
        <div className="auth-card">
          <h1 className="auth-logo">ADHDone</h1>
          <p className="auth-tagline">Your account is waiting for approval.</p>
          <p className="auth-pending-text">
            You'll be able to use the app as soon as it's approved.
          </p>
          <button className="auth-submit" onClick={handleSignOut}>
            Sign out
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className={`app ${isDemo ? "is-demo" : ""}`}>
      <div className="app-header">
        <h1>ADHDone</h1>
        <div className="app-header-actions">
          {!isDemo && <button className="signout-btn icon-btn" onClick={() => setShowReminders(true)} aria-label="Reminders" title="Reminders">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
              <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
            </svg>
          </button>}
          <button className="signout-btn" onClick={handleSignOut}>
            {isDemo ? "Exit demo" : "Sign out"}
          </button>
        </div>
      </div>

      {isDemo && (
        <div className="demo-banner">
          <strong>You're trying the demo.</strong> Add, edit and plan anything; it all resets
          tomorrow. AI requests are limited per day, and reminders are off in the demo.
        </div>
      )}

      {!isOnline && (
        <div className="offline-banner">
          You're offline. Showing your last saved data; changes can't be saved until you reconnect.
        </div>
      )}

      {activeTab === "tasks" && (
        <>
          <div className="planner-date-row">
            <label className="planner-date-label">Planning for</label>
            <input
              type="date"
              className="planner-date-input"
              value={planDate}
              min={new Date().toISOString().split("T")[0]}
              onChange={(e) => handlePlanDateChange(e.target.value)}
            />
            {planFixed.length > 0 && (
              <span className="planner-fixed-hint">
                {planFixed.length} fixed task{planFixed.length > 1 ? "s" : ""} that day
              </span>
            )}
          </div>
          <TaskList
            tasks={tasks}
            todayFixed={planFixed}
            onAdd={addTask}
            onPlanDay={handlePlanDay}
            onUpdate={updateTask}
            onDelete={deleteTask}
            onSkipDay={skipDay}
            onAiBreakdown={aiBreakdown}
            onEdit={setEditingTask}
          />
        </>
      )}

      {activeTab === "done" && (
        <div className="done-section">
          {doneTasks.length === 0 ? (
            <p className="empty-state">No completed tasks yet.</p>
          ) : (
            <ul className="task-items">
              {doneTasks.map((task) => (
                <li key={task.id} className="task-item done">
                  <div className="task-item-main">
                    <span className="task-item-title">{task.title}</span>
                    <div className="task-item-actions">
                      <button className="action-btn" onClick={() => updateTask(task.id, { status: "pending" })}>Undo</button>
                      <button className="action-btn danger" onClick={() => deleteTask(task.id)}>Delete</button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {activeTab === "schedule" && (
        <>
          <div className="planner-date-row">
            {inPlanningMode ? (
              <label className="planner-date-label">
                Planning for {new Date(planDate + "T12:00:00").toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}
              </label>
            ) : (
              <>
                <label className="planner-date-label">Schedule for</label>
                <input
                  type="date"
                  className="planner-date-input"
                  value={planDate}
                  onChange={(e) => handlePlanDateChange(e.target.value)}
                />
              </>
            )}
            {planFixed.length > 0 && (
              <span className="planner-fixed-hint">
                {planFixed.length} fixed task{planFixed.length > 1 ? "s" : ""} that day
              </span>
            )}
          </div>

          {planFlexible.length > 0 && schedule.length === 0 && (
            <>
              <TaskForm onSubmit={handleSubmit} loading={loading} offline={!isOnline} />
              {error && <p className="error">{error}</p>}
            </>
          )}

          {schedule.length > 0 && (
            <>
              <div className="schedule-actions">
                <button className="save-schedule-btn" onClick={saveSchedule} disabled={saving}>
                  {saving ? "Saving..." : "Save this schedule"}
                </button>
                <button className="action-btn" onClick={() => setSchedule([])}>Discard</button>
              </div>
              <Schedule
                schedule={schedule}
                planDate={planDate}
                onBlocksChange={handleUnsavedBlocksChange}
                onAiAdjust={handleUnsavedAiAdjust}
                adjusting={adjusting}
              />
            </>
          )}

          {!inPlanningMode && (
            <div className="saved-header-actions">
              <button className="plan-day-btn" onClick={() => setActiveTab("tasks")}>
                + Build a new schedule
              </button>
            </div>
          )}

          {savedSchedules.length > 0 && schedule.length === 0 && (
            <SavedSchedules
              schedules={savedSchedules}
              onDelete={deleteSchedule}
              onBlocksChange={handleSavedBlocksChange}
              onAiAdjust={handleAiAdjust}
              adjusting={adjusting}
            />
          )}

          {!inPlanningMode && savedSchedules.length === 0 && (
            <p className="empty-state">No schedule for this date yet.</p>
          )}
        </>
      )}

      {activeTab === "calendar" && (
        <Calendar
          tasks={tasks}
          monthSchedules={monthSchedules}
          onMonthChange={fetchMonthSchedules}
          onViewDate={handleViewDate}
          onPlanDate={handleCalendarPlanDate}
        />
      )}

      {activeTab === "notes" && <Notes api={API} offline={!isOnline} onMakeTask={addTask} />}

      {showReminders && (
        <ReminderSettings api={API} offline={!isOnline} onClose={() => setShowReminders(false)} />
      )}

      <NavBar activeTab={activeTab} onTabChange={setActiveTab} />

      {editingTask && (
        <EditTaskPanel
          task={editingTask}
          subtasks={editingSubtasks}
          onClose={() => setEditingTask(null)}
          onSaveTask={saveTaskEdits}
          onAddSubtask={addSubtask}
          onDeleteSubtask={deleteSubtask}
        />
      )}
    </div>
  );
}

export default App;
