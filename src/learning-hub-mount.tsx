import React, { useState, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import './learning-hub.css';
import { WhiteboardVideoExplainer } from './components/WhiteboardVideoExplainer';
import { DailyQuizArena } from './components/DailyQuizArena';
import { type VoiceLanguageMode, stopIndianVoice } from './utils/indianVoice';

interface SharedLearningState {
  activeStudentTab: string;
  explainerTopic: string;
  explainerLanguage: VoiceLanguageMode;
  autoGenerateSignal: number;
}

type StateListener = (state: SharedLearningState) => void;

const listeners = new Set<StateListener>();
let sharedState: SharedLearningState = {
  activeStudentTab: 'hw',
  explainerTopic: '',
  explainerLanguage: 'Hinglish',
  autoGenerateSignal: 0,
};

function updateSharedState(patch: Partial<SharedLearningState>) {
  sharedState = { ...sharedState, ...patch };
  listeners.forEach((fn) => fn(sharedState));
}

function useSharedLearningState(): SharedLearningState {
  const [state, setState] = useState<SharedLearningState>(sharedState);
  useEffect(() => {
    listeners.add(setState);
    setState(sharedState);
    return () => {
      listeners.delete(setState);
    };
  }, []);
  return state;
}

declare global {
  interface Window {
    switchStudentTab?: (tab: string) => void;
    __svisOnStudentTabChange?: (tab: string) => void;
    __svisOpenDoubtSolverWithTopic?: (topic: string, language?: VoiceLanguageMode) => void;
  }
}

window.__svisOnStudentTabChange = (tab: string) => {
  if (tab !== 'doubt-solver') {
    stopIndianVoice();
  }
  updateSharedState({ activeStudentTab: tab });
};

window.__svisOpenDoubtSolverWithTopic = (topic: string, language: VoiceLanguageMode = 'Hinglish') => {
  stopIndianVoice();
  updateSharedState({
    activeStudentTab: 'doubt-solver',
    explainerTopic: topic,
    explainerLanguage: language,
    autoGenerateSignal: sharedState.autoGenerateSignal + 1,
  });
  window.switchStudentTab?.('doubt-solver');
  const pane = document.getElementById('paneStudDoubtSolver');
  if (pane) {
    pane.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
};

const DoubtSolverTabHost: React.FC = () => {
  const state = useSharedLearningState();
  return (
    <WhiteboardVideoExplainer
      initialTopic={state.explainerTopic}
      initialLanguage={state.explainerLanguage}
      autoGenerateSignal={state.autoGenerateSignal}
      isActive={state.activeStudentTab === 'doubt-solver'}
    />
  );
};

const DailyQuizTabHost: React.FC = () => {
  const state = useSharedLearningState();
  return <DailyQuizArena isActive={state.activeStudentTab === 'daily-quiz'} />;
};

function mountLearningModules() {
  const quizPane = document.getElementById('paneStudDailyQuiz');
  const doubtPane = document.getElementById('paneStudDoubtSolver');
  if (quizPane && quizPane.style.display !== 'none' && sharedState.activeStudentTab !== 'daily-quiz') {
    updateSharedState({ activeStudentTab: 'daily-quiz' });
  } else if (doubtPane && doubtPane.style.display !== 'none' && sharedState.activeStudentTab !== 'doubt-solver') {
    updateSharedState({ activeStudentTab: 'doubt-solver' });
  }

  const doubtRoot = document.getElementById('svis-doubt-solver-root');
  if (doubtRoot && !doubtRoot.hasAttribute('data-mounted')) {
    doubtRoot.setAttribute('data-mounted', 'true');
    createRoot(doubtRoot).render(
      <React.StrictMode>
        <DoubtSolverTabHost />
      </React.StrictMode>
    );
  }

  const quizRoot = document.getElementById('svis-daily-quiz-root');
  if (quizRoot && !quizRoot.hasAttribute('data-mounted')) {
    quizRoot.setAttribute('data-mounted', 'true');
    createRoot(quizRoot).render(
      <React.StrictMode>
        <DailyQuizTabHost />
      </React.StrictMode>
    );
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mountLearningModules);
} else {
  mountLearningModules();
}
window.addEventListener('load', mountLearningModules);
