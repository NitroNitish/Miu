import React from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ChatProvider } from './context/ChatContext';
import { CallProvider } from './context/CallContext';

import { SplashScreen } from './pages/SplashScreen';
import { AuthPage } from './pages/AuthPage';
import { JoinPage } from './pages/JoinPage';
import { ChatPage } from './pages/ChatPage';
import { ProfilePage } from './pages/ProfilePage';

const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return (
    <div className="h-full h-[100dvh] max-h-[100dvh] w-full overflow-hidden flex flex-col bg-[#F7F4EF] dark:bg-[#111214] text-[#1C1B1F] dark:text-[#F5F5F5] transition-colors duration-200">
      {children}
    </div>
  );
};

const AuthLoadingScreen: React.FC = () => (
  <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#F7F4EF] dark:bg-[#111214] text-[#1C1B1F] dark:text-[#F5F5F5] select-none transition-colors duration-200">
    <h1 className="text-[48px] font-bold tracking-[-2px] leading-none animate-pulse">
      miu<span className="text-[#A99BCB] dark:text-[#B6A4DC]">.</span>
    </h1>
  </div>
);

// Requires authentication (or redirects to Auth page first)
const ProtectedRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();
  const location = useLocation();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <>{children}</>;
};

// Public Auth route: if browser is already known / logged in, open Miu chatbot directly
const PublicAuthRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  if (user) {
    return <Navigate to="/chat" replace />;
  }

  return <>{children}</>;
};

// Entry route: opens Miu chatbot directly on known browsers, otherwise Auth page first
const RootRedirect: React.FC = () => {
  const { user, isLoading } = useAuth();

  if (isLoading) {
    return <AuthLoadingScreen />;
  }

  return <Navigate to={user ? '/chat' : '/login'} replace />;
};

export function App() {
  return (
    <ThemeProvider>
      <AuthProvider>
        <ChatProvider>
          <CallProvider>
            <BrowserRouter>
              <AppLayout>
                <Routes>
                  {/* Root: Auth page first on unknown browsers, Miu chatbot directly on known browsers */}
                  <Route path="/" element={<RootRedirect />} />
                  <Route path="/splash" element={<SplashScreen />} />
                  <Route
                    path="/login"
                    element={
                      <PublicAuthRoute>
                        <AuthPage />
                      </PublicAuthRoute>
                    }
                  />
                  <Route path="/auth" element={<Navigate to="/login" replace />} />
                  <Route path="/join" element={<JoinPage />} />
                  <Route path="/join/:token" element={<JoinPage />} />
                  <Route path="/invite" element={<JoinPage />} />
                  <Route path="/invite/:token" element={<JoinPage />} />

                  {/* Primary AI Chatbot & Magic Layer Screen (Protected) */}
                  <Route
                    path="/chat"
                    element={
                      <ProtectedRoute>
                        <ChatPage />
                      </ProtectedRoute>
                    }
                  />

                  {/* Prevent exposing inbox/contacts in normal interface */}
                  <Route path="/chats" element={<Navigate to="/chat" replace />} />

                  {/* Profile & Settings (Protected) */}
                  <Route
                    path="/profile"
                    element={
                      <ProtectedRoute>
                        <ProfilePage />
                      </ProtectedRoute>
                    }
                  />

                  {/* Fallback */}
                  <Route path="*" element={<RootRedirect />} />
                </Routes>
              </AppLayout>
            </BrowserRouter>
          </CallProvider>
        </ChatProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
