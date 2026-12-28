import React, { useState, useEffect } from 'react';
import { Dumbbell, Plus, Calendar, LogOut, LogIn } from 'lucide-react';
import { storage, programStorage, activityStorage, sessionStorage, exerciseStorage } from './storage/adapter';
import { isAuthenticated, isAnonymous, getEmailFromToken } from './storage/auth';
import { logout, isOidcConfigured, login } from './storage/oidc';
import { syncPull, initSyncListeners } from './storage/sync';
import { SyncStatus } from './components/SyncStatus';
import { Toast } from './components/Toast';
import { ProgramList } from './components/ProgramList';
import { CreateProgram } from './components/CreateProgram';
import { GZCLPSetup } from './components/GZCLPSetup';
import { BalletSetup } from './components/BalletSetup';
import { RollingCalendar } from './components/RollingCalendar';
import { SessionView } from './components/SessionView';
import { ExercisePage } from './components/ExercisePage';
import type { Program, Activity, Session, Exercise, GZCLPWorkoutDay } from './types';
import { gzclpDaysKey, workoutDayFor, activitiesForDay } from './utils/gzclp';
import { listExercises, renameExercise } from './utils/exercises';
import { exerciseBaseId } from './utils/exerciseCatalog';
import type { History } from './utils/exerciseHistory';
import { withLoggedActivities, endSession, hasResult, lastNextNote } from './utils/session';

type ViewType = 'loading' | 'home' | 'programs' | 'create-program' | 'gzclp-setup' | 'ballet-setup' | 'session';

export default function App() {
  const [view, setView] = useState<ViewType>('loading');
  const [programs, setPrograms] = useState<Program[]>([]);
  const [activities, setActivities] = useState<Record<string, Activity[]>>({});
  const [sessions, setSessions] = useState<Record<string, Session>>({});
  // GZCLP day templates per program id
  const [gzclpDays, setGzclpDays] = useState<Record<string, GZCLPWorkoutDay[]>>({});
  const [currentSession, setCurrentSession] = useState<{
    program: Program;
    activities: Activity[];
    session: Session;
    lastNextNote?: { date: string; notes: string };
  } | null>(null);
  // Stored exercises; the others are worked out from the activities
  const [storedExercises, setStoredExercises] = useState<Exercise[]>([]);

  // The exercise page, over the calendar or a workout
  const [openExercise, setOpenExercise] = useState<Activity | null>(null);

  const history: History = {
    programs,
    activities,
    gzclpDays,
    sessions: Object.values(sessions),
    exercises: listExercises(programs, activities, storedExercises),
  };

  useEffect(() => {
    loadData();
    initSyncListeners();

    // Refresh data when sync pulls new changes
    const onSyncUpdate = () => loadData();
    window.addEventListener('sync:updated', onSyncUpdate);

    // Initial pull if authenticated
    if (isAuthenticated()) {
      syncPull().catch(console.error);
    }

    return () => window.removeEventListener('sync:updated', onSyncUpdate);
  }, []);

  async function loadData() {
    // Check if we need to clear old data (breaking change migration)
    const hasNewFormat = await storage.get<string[]>('programs:list');
    const hasOldFormat = await storage.get('program:current');
    
    if (hasOldFormat && !hasNewFormat) {
      // Clear old GZCLP data
      await storage.clear();
    }

    // Load programs
    const loadedPrograms = await programStorage.getAll();
    setPrograms(loadedPrograms);

    // Load activities for each program
    const loadedActivities: Record<string, Activity[]> = {};
    const loadedDays: Record<string, GZCLPWorkoutDay[]> = {};
    for (const program of loadedPrograms) {
      loadedActivities[program.id] = await activityStorage.getByProgram(program.id);
      if (program.type === 'gzclp') {
        loadedDays[program.id] = await storage.get<GZCLPWorkoutDay[]>(gzclpDaysKey(program.id)) || [];
      }
    }
    setActivities(loadedActivities);
    setGzclpDays(loadedDays);
    setStoredExercises(await exerciseStorage.getAll());

    // All sessions: the calendar decides which days to show, so a date range here can't
    // disagree with it and hide a session (as the UTC range did, #40)
    const loadedSessions = await sessionStorage.getAll();
    
    const sessionMap: Record<string, Session> = {};
    for (const session of loadedSessions) {
      sessionMap[`${session.date}:${session.programId}`] = session;
    }
    setSessions(sessionMap);

    // Background sync reloads (sync:updated) must not navigate away from the current view (#32)
    setView(v => (v === 'loading' ? 'home' : v));
  }

  async function handleCreateProgram(program: Program, programActivities: Activity[]) {
    await programStorage.save(program);
    await activityStorage.saveAll(program.id, programActivities);
    
    setPrograms([...programs, program]);
    setActivities({ ...activities, [program.id]: programActivities });
    setView('home');
  }

  async function handleSaveExercise(exercise: Exercise) {
    await exerciseStorage.save(exercise);
    setStoredExercises(prev => [...prev.filter(e => e.id !== exercise.id), exercise]);
  }

  // Renames an exercise in every program, or merges another one into it
  async function handleRenameExercise(renamed: Exercise, other?: Exercise) {
    const { exercise, activities: changed } = renameExercise(renamed, other, history.exercises, activities);
    await handleSaveExercise(exercise);
    for (const [programId, list] of Object.entries(changed)) await activityStorage.saveAll(programId, list);
    if (other && storedExercises.some(e => e.id === other.id)) {
      await exerciseStorage.delete(other.id);
      setStoredExercises(prev => prev.filter(e => e.id !== other.id));
    }
    setActivities(prev => ({ ...prev, ...changed }));
    setCurrentSession(prev => prev && {
      ...prev,
      activities: prev.activities.map(a => ({
        ...a, name: changed[a.programId]?.find(x => x.id === a.id)?.name ?? a.name,
      })),
    });
  }

  // The program's sessions stay, but only its activities say which exercises they were
  // of: store those that are logged and not also known from another program
  async function keepExercises(programId: string) {
    const logged = new Set(history.sessions
      .filter(s => s.programId === programId)
      .flatMap(s => s.activities.map(log => exerciseBaseId(log.activityId))));
    const elsewhere = new Set(programs
      .filter(p => p.id !== programId)
      .flatMap(p => (activities[p.id] || []).map(a => exerciseBaseId(a.id))));
    const isLost = (id: string) => logged.has(id) && !elsewhere.has(id);
    for (const exercise of history.exercises.filter(e => e.ids.some(isLost))) {
      await handleSaveExercise(exercise);
    }
  }

  async function handleDeleteProgram(programId: string) {
    await keepExercises(programId);
    await programStorage.delete(programId);
    if (gzclpDays[programId]) await storage.delete(gzclpDaysKey(programId));
    setPrograms(programs.filter(p => p.id !== programId));
    const newActivities = { ...activities };
    delete newActivities[programId];
    setActivities(newActivities);
  }

  async function handleImportProgram(program: Program, programActivities: Activity[]) {
    await programStorage.save(program);
    await activityStorage.saveAll(program.id, programActivities);
    
    setPrograms([...programs, program]);
    setActivities({ ...activities, [program.id]: programActivities });
  }

  async function handleUpdateProgram(program: Program) {
    await programStorage.save(program);
    setPrograms(prev => prev.map(p => (p.id === program.id ? program : p)));
  }

  async function handleGZCLPComplete(program: Program, programActivities: Activity[], workoutDays: GZCLPWorkoutDay[]) {
    await programStorage.save(program);
    await activityStorage.saveAll(program.id, programActivities);
    await storage.set(gzclpDaysKey(program.id), workoutDays);

    setPrograms([...programs, program]);
    setActivities({ ...activities, [program.id]: programActivities });
    setGzclpDays({ ...gzclpDays, [program.id]: workoutDays });
    setView('home');
  }

  async function handleStartSession(programId: string, date: string) {
    const program = programs.find(p => p.id === programId);
    if (!program) return;

    const sessionKey = `${date}:${programId}`;
    // Storage is the source of truth: never replace a session the in-memory map missed
    let session = sessions[sessionKey] ?? await sessionStorage.get(date, programId) ?? undefined;

    // GZCLP sessions follow one day of the rotation (#20)
    const workoutDay = program.type === 'gzclp'
      ? workoutDayFor(program, gzclpDays[programId] || [], session)
      : undefined;

    // Starting a skipped day (New workout) reopens it; a skip logs nothing to lose
    if (session?.status === 'skipped') {
      session = {
        ...session,
        status: 'in-progress',
        startTime: new Date().toISOString(),
        skipReason: undefined,
        ...(workoutDay ? { workoutDay: workoutDay.dayNumber } : {}),
      };
      await sessionStorage.save(session);
    }

    if (!session) {
      session = {
        id: `session_${Date.now()}`,
        programId,
        date,
        status: 'in-progress',
        startTime: new Date().toISOString(),
        activities: [],
        ...(workoutDay ? { workoutDay: workoutDay.dayNumber } : {}),
      };
      await sessionStorage.save(session);
    }
    setSessions(prev => ({ ...prev, [sessionKey]: session! }));

    const earlierSessions = await sessionStorage.getByDateRange('0000-00-00', date);
    const all = activities[programId] || [];

    setCurrentSession({
      program,
      // The day's plan plus exercises this session added (#65)
      activities: withLoggedActivities(activitiesForDay(all, workoutDay), session, all),
      session,
      lastNextNote: lastNextNote(earlierSessions, programId, date),
    });
    setView('session');
  }

  async function handleSkipSession(programId: string, date: string, reason?: string) {
    const sessionKey = `${date}:${programId}`;
    const session: Session = {
      id: `session_${Date.now()}`,
      programId,
      date,
      status: 'skipped',
      activities: [],
      skipReason: reason,
    };
    
    await sessionStorage.save(session);
    setSessions({ ...sessions, [sessionKey]: session });
  }

  async function handleUpdateSession(session: Session) {
    await sessionStorage.save(session);
    const sessionKey = `${session.date}:${session.programId}`;
    setSessions(prev => ({ ...prev, [sessionKey]: session }));
    setCurrentSession(prev => (prev && prev.session.id === session.id ? { ...prev, session } : prev));
  }

  // An exercise added mid-workout (#65). A new one is stored with the program's
  // activities (adhoc unless it joins the plan), as is a stored one that joins the plan;
  // the session logs it as added.
  async function handleAddActivity(activity: Activity, store: boolean) {
    const programId = activity.programId;
    if (store) {
      const stored = activities[programId] || [];
      const updated = stored.some(a => a.id === activity.id)
        ? stored.map(a => (a.id === activity.id ? activity : a))
        : [...stored, activity];
      await activityStorage.saveAll(programId, updated);
      setActivities(prev => ({ ...prev, [programId]: updated }));
    }
    setCurrentSession(prev => (prev && prev.program.id === programId && !prev.activities.some(a => a.id === activity.id)
      ? { ...prev, activities: [...prev.activities, activity] }
      : prev));
  }

  // Ends an unfinished workout from an earlier day without finishing it (#66)
  async function handleEndSession(programId: string, date: string) {
    const stored = sessions[`${date}:${programId}`] ?? await sessionStorage.get(date, programId);
    if (!stored || stored.status !== 'in-progress') return;
    const ended = endSession(stored, new Date());
    await sessionStorage.save(ended);
    setSessions(prev => ({ ...prev, [`${date}:${programId}`]: ended }));

    // A GZCLP day that logged something counts as done for the rotation
    const program = programs.find(p => p.id === programId);
    if (program && ended.workoutDay !== undefined && ended.activities.some(hasResult)) {
      const updated = { ...program, lastWorkoutDay: ended.workoutDay };
      await programStorage.save(updated);
      setPrograms(prev => prev.map(p => (p.id === updated.id ? updated : p)));
    }
  }

  async function handleUpdateActivities(programId: string, updatedActivities: Activity[]) {
    await activityStorage.saveAll(programId, updatedActivities);
    setActivities({ ...activities, [programId]: updatedActivities });

    // Also update currentSession if it's for the same program
    if (currentSession && currentSession.program.id === programId) {
      setCurrentSession({ ...currentSession, activities: updatedActivities });
    }
  }

  async function handleCompleteSession(session: Session) {
    await sessionStorage.save(session);
    const sessionKey = `${session.date}:${session.programId}`;
    setSessions({ ...sessions, [sessionKey]: session });

    // Advance the GZCLP rotation past the day just finished
    const program = programs.find(p => p.id === session.programId);
    if (program && session.workoutDay !== undefined) {
      const updated = { ...program, lastWorkoutDay: session.workoutDay };
      await programStorage.save(updated);
      setPrograms(programs.map(p => (p.id === updated.id ? updated : p)));
    }
    setCurrentSession(null);
    setView('home');
  }

  if (view === 'loading') {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-center">
          <Dumbbell className="w-12 h-12 text-blue-500 mx-auto mb-4 animate-pulse" />
          <p className="text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  if (view === 'create-program') {
    return (
      <CreateProgram
        programs={programs}
        existingActivities={activities}
        onComplete={handleCreateProgram}
        onCancel={() => setView('home')}
        onSelectGZCLP={() => setView('gzclp-setup')}
        onSelectBallet={() => setView('ballet-setup')}
      />
    );
  }

  if (view === 'gzclp-setup') {
    return (
      <GZCLPSetup
        history={history}
        onComplete={handleGZCLPComplete}
        onCancel={() => setView('home')}
      />
    );
  }

  if (view === 'ballet-setup') {
    return (
      <BalletSetup
        onComplete={handleCreateProgram}
        onCancel={() => setView('home')}
      />
    );
  }

  const exercisePage = openExercise && (
    <ExercisePage
      activity={openExercise}
      history={history}
      onSave={handleSaveExercise}
      onRename={handleRenameExercise}
      onClose={() => setOpenExercise(null)}
    />
  );

  if (view === 'session' && currentSession) {
    return (
      <>
      <SessionView
        program={currentSession.program}
        activities={currentSession.activities}
        session={currentSession.session}
        history={history}
        lastNextNote={currentSession.lastNextNote}
        onSaveExercise={handleSaveExercise}
        onOpenExercise={setOpenExercise}
        onAddActivity={handleAddActivity}
        onRemoveActivity={(activityId) => setCurrentSession(prev => (prev
          ? { ...prev, activities: prev.activities.filter(x => x.id !== activityId) }
          : prev))}
        onUpdateSession={handleUpdateSession}
        onComplete={handleCompleteSession}
        onUpdateActivities={(updatedActivities) =>
          handleUpdateActivities(currentSession.program.id, updatedActivities)
        }
        onCancel={() => {
          setCurrentSession(null);
          setView('home');
        }}
      />
      {exercisePage}
      </>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50">
      {/* Header */}
      <div className="bg-white border-b border-gray-200 sticky top-0 z-10">
        <div className="max-w-4xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Dumbbell className="w-6 h-6 text-blue-500" />
              <h1 className="text-xl font-bold text-gray-900">Workout Tracker</h1>
            </div>

            <div className="flex items-center gap-3">
              <nav className="flex gap-2">
                <button
                  onClick={() => setView('home')}
                  className={`flex items-center gap-1 px-3 py-2 rounded-lg transition-colors ${
                    view === 'home' ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Calendar className="w-4 h-4" />
                  <span>Calendar</span>
                </button>
                <button
                  onClick={() => setView('programs')}
                  className={`flex items-center gap-1 px-3 py-2 rounded-lg transition-colors ${
                    view === 'programs' ? 'bg-blue-100 text-blue-700' : 'text-gray-600 hover:bg-gray-100'
                  }`}
                >
                  <Plus className="w-4 h-4" />
                  <span>Programs</span>
                </button>
              </nav>

              {isAuthenticated() && (
                <div className="flex items-center gap-2 pl-2 border-l border-gray-200">
                  <SyncStatus />
                  <span className="text-xs text-gray-500 hidden sm:inline">{getEmailFromToken()}</span>
                  <button
                    onClick={logout}
                    className="p-1.5 text-gray-400 hover:text-gray-600 rounded-lg hover:bg-gray-100 transition-colors"
                    title="Sign out"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              )}

              {isAnonymous() && isOidcConfigured() && (
                <button
                  onClick={() => login()}
                  className="flex items-center gap-1 text-xs text-blue-500 hover:text-blue-700 pl-2 border-l border-gray-200"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign in to sync</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="max-w-4xl mx-auto">
        {view === 'home' && (
          <>
            {programs.length === 0 ? (
              <div className="p-8 text-center">
                <Dumbbell className="w-16 h-16 text-gray-300 mx-auto mb-4" />
                <h2 className="text-xl font-semibold text-gray-900 mb-2">No programs yet</h2>
                <p className="text-gray-500 mb-6">Create your first workout program to get started</p>
                <button
                  onClick={() => setView('create-program')}
                  className="px-6 py-3 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors"
                >
                  Create Program
                </button>
              </div>
            ) : (
              <RollingCalendar
                programs={programs}
                activities={activities}
                sessions={sessions}
                gzclpDays={gzclpDays}
                onStartSession={handleStartSession}
                onSkipSession={handleSkipSession}
                onEndSession={handleEndSession}
                onSplitSession={() => {}}
                onOpenExercise={setOpenExercise}
              />
            )}
          </>
        )}

        {view === 'programs' && (
          <ProgramList
            programs={programs}
            activities={activities}
            onCreateProgram={() => setView('create-program')}
            onSelectProgram={() => {}}
            onDeleteProgram={handleDeleteProgram}
            onImportProgram={handleImportProgram}
            onUpdateProgram={handleUpdateProgram}
          />
        )}
      </div>
      {exercisePage}
      <Toast />
    </div>
  );
}
