import type { Program, Activity, Session, Exercise, ExerciseReference, ResearchNote } from '../types';
import { localGet, localSet, localDelete, localList, localClear } from './local';
import { isAuthenticated } from './auth';
import { markDirty, scheduleSyncPush } from './sync';

// Storage key patterns:
// - programs:list -> string[] (array of program IDs)
// - programs:{id} -> Program
// - activities:{programId} -> Activity[]
// - sessions:{date}:{programId} -> Session
// - exercises:{id} -> Exercise
// - notes:{id} -> ResearchNote

export const storage = {
  async get<T = unknown>(key: string): Promise<T | null> {
    return localGet<T>(key);
  },

  async set(key: string, value: unknown): Promise<boolean> {
    const result = localSet(key, value);
    if (result && isAuthenticated()) {
      markDirty(key);
      scheduleSyncPush();
    }
    return result;
  },

  async delete(key: string): Promise<boolean> {
    const result = localDelete(key);
    if (result && isAuthenticated()) {
      markDirty(key, true);
      scheduleSyncPush();
    }
    return result;
  },

  async list(prefix: string = ''): Promise<string[]> {
    return localList(prefix);
  },

  async clear(): Promise<boolean> {
    return localClear();
  }
};

// Helper functions for typed access
export const programStorage = {
  async getAll(): Promise<Program[]> {
    const ids = await storage.get<string[]>('programs:list') || [];
    const programs: Program[] = [];
    for (const id of ids) {
      const program = await storage.get<Program>(`programs:${id}`);
      if (program) programs.push(program);
    }
    return programs;
  },

  async get(id: string): Promise<Program | null> {
    return storage.get<Program>(`programs:${id}`);
  },

  async save(program: Program): Promise<boolean> {
    const ids = await storage.get<string[]>('programs:list') || [];
    if (!ids.includes(program.id)) {
      ids.push(program.id);
      await storage.set('programs:list', ids);
    }
    return storage.set(`programs:${program.id}`, program);
  },

  async delete(id: string): Promise<boolean> {
    const ids = await storage.get<string[]>('programs:list') || [];
    const newIds = ids.filter(i => i !== id);
    await storage.set('programs:list', newIds);
    await storage.delete(`activities:${id}`);
    return storage.delete(`programs:${id}`);
  }
};

export const activityStorage = {
  async getByProgram(programId: string): Promise<Activity[]> {
    return await storage.get<Activity[]>(`activities:${programId}`) || [];
  },

  async saveAll(programId: string, activities: Activity[]): Promise<boolean> {
    return storage.set(`activities:${programId}`, activities);
  }
};

export const sessionStorage = {
  async get(date: string, programId: string): Promise<Session | null> {
    return storage.get<Session>(`sessions:${date}:${programId}`);
  },

  async save(session: Session): Promise<boolean> {
    return storage.set(`sessions:${session.date}:${session.programId}`, session);
  },

  async getAll(): Promise<Session[]> {
    const keys = await storage.list('sessions:');
    const sessions: Session[] = [];
    for (const key of keys) {
      const session = await storage.get<Session>(key);
      if (session) sessions.push(session);
    }
    return sessions;
  },

  async getByDateRange(startDate: string, endDate: string): Promise<Session[]> {
    const sessions = await sessionStorage.getAll();
    return sessions.filter(s => s.date >= startDate && s.date <= endDate);
  }
};

export const exerciseStorage = {
  async getAll(): Promise<Exercise[]> {
    const exercises: Exercise[] = [];
    for (const key of (await storage.list('exercises:')).sort()) {
      const exercise = await storage.get<Exercise>(key);
      if (exercise) exercises.push(exercise);
    }
    return exercises;
  },

  async save(exercise: Exercise): Promise<boolean> {
    return storage.set(`exercises:${exercise.id}`, exercise);
  },

  async delete(id: string): Promise<boolean> {
    return storage.delete(`exercises:${id}`);
  },
};

export const noteStorage = {
  async getAll(): Promise<ResearchNote[]> {
    const notes: ResearchNote[] = [];
    for (const key of await storage.list('notes:')) {
      const note = await storage.get<ResearchNote>(key);
      if (note) notes.push(note);
    }
    return notes;
  },

  async get(id: string): Promise<ResearchNote | null> {
    return storage.get<ResearchNote>(`notes:${id}`);
  },

  async save(note: ResearchNote): Promise<boolean> {
    return storage.set(`notes:${note.id}`, note);
  },

  async delete(id: string): Promise<boolean> {
    return storage.delete(`notes:${id}`);
  },
};

export const referenceStorage = {
  async get(exerciseId: string): Promise<ExerciseReference | null> {
    return storage.get<ExerciseReference>(`references:${exerciseId}`);
  },

  async save(ref: ExerciseReference): Promise<boolean> {
    return storage.set(`references:${ref.exerciseId}`, ref);
  },

  async getAll(): Promise<ExerciseReference[]> {
    const keys = await storage.list('references:');
    const refs: ExerciseReference[] = [];
    for (const key of keys) {
      const ref = await storage.get<ExerciseReference>(key);
      if (ref) refs.push(ref);
    }
    return refs;
  },
};
