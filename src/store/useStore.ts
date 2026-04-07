import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface StudentInfo {
  id: string;
  name: string;
  color?: string;
  avatar?: string;
}

interface AppState {
  currentStudent: StudentInfo | null;
  classDate: string | null;
  setCurrentStudent: (student: StudentInfo | null) => void;
  setClassDate: (date: string | null) => void;
}

export const useStore = create<AppState>()(
  persist(
    (set) => ({
      currentStudent: null,
      classDate: null,
      setCurrentStudent: (student) => set({ currentStudent: student }),
      setClassDate: (date) => set({ classDate: date }),
    }),
    {
      name: 'english-ta-storage', // 存在 localStorage 中，防止刷新丢失
    }
  )
);
