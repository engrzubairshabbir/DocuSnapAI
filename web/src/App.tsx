import React, { useState, useEffect } from 'react';
import { Navbar } from './components/Navbar.tsx';
import { ConversationalSearch } from './components/ConversationalSearch.tsx';
import { SmartVault } from './components/SmartVault.tsx';
import { CloudSyncView } from './components/CloudSyncView.tsx';
import { DocumentInspectorModal } from './components/DocumentInspectorModal.tsx';
import { UploadModal } from './components/UploadModal.tsx';
import { IosInstallPrompt } from './components/IosInstallPrompt.tsx';
import { Footer } from './components/Footer.tsx';
import { DocumentEntity } from './types.ts';
import { 
  ensureAuthUser, 
  subscribeToDocuments, 
  subscribeToUserQuota,
  UserQuotaInfo,
  auth, 
  loginWithGoogle,
  logoutUser,
  handleAuthRedirectResult
} from './firebase.ts';
import { Sparkles, Folder, Cloud, CheckCircle2, X } from 'lucide-react';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'search' | 'vault' | 'sync'>('search');
  const [documents, setDocuments] = useState<DocumentEntity[]>([]);
  const [selectedDocument, setSelectedDocument] = useState<DocumentEntity | null>(null);
  const [isUploadOpen, setIsUploadOpen] = useState(false);
  const [userId, setUserId] = useState<string>('');
  const [isAnonymous, setIsAnonymous] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [userDisplayName, setUserDisplayName] = useState<string | null>(null);
  const [userPhotoUrl, setUserPhotoUrl] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [quotaInfo, setQuotaInfo] = useState<UserQuotaInfo>({ quotaMaxDocs: null, activeTier: null });
  const [signInWelcome, setSignInWelcome] = useState<{ name: string; email: string } | null>(null);

  // 1. Maintain Firebase Auth session (including OAuth redirect fallback)
  useEffect(() => {
    handleAuthRedirectResult().then((redirectUser) => {
      if (redirectUser && !redirectUser.isAnonymous) {
        setSignInWelcome({
          name: redirectUser.displayName || 'Google User',
          email: redirectUser.email || ''
        });
      }
    });
    const unsubAuth = auth.onAuthStateChanged((user) => {
      if (user) {
        setUserId(user.uid);
        setIsAnonymous(user.isAnonymous);
        setUserEmail(user.email);
        setUserDisplayName(user.displayName);
        setUserPhotoUrl(user.photoURL);
      } else {
        ensureAuthUser().then((anon) => {
          if (anon) {
            setUserId(anon.uid);
            setIsAnonymous(anon.isAnonymous);
            setUserEmail(anon.email);
            setUserDisplayName(anon.displayName);
            setUserPhotoUrl(anon.photoURL);
          }
        });
      }
    });

    return () => unsubAuth();
  }, []);

  // 2. Subscribe to non-blocking paginated Firestore sync & user quota whenever userId changes
  useEffect(() => {
    if (!userId) return;
    const unsubscribe = subscribeToDocuments(
      userId,
      (updatedDocs) => {
        setDocuments(updatedDocs);
      },
      (progress) => {
        setIsSyncing(progress.isSyncing);
      }
    );
    const unsubQuota = subscribeToUserQuota(userId, (q) => {
      setQuotaInfo(q);
    });

    return () => {
      unsubscribe();
      unsubQuota();
    };
  }, [userId]);

  const handleDocumentAdded = (newDoc: DocumentEntity) => {
    setDocuments((prev) => [newDoc, ...prev]);
    setSelectedDocument(newDoc);
  };

  return (
    <div className="min-h-screen bg-[#0B0F19] text-gray-100 flex flex-col pb-20 md:pb-10">
      {/* Top Navigation */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onOpenUpload={() => setIsUploadOpen(true)}
        userId={userId}
        isAnonymous={isAnonymous}
        userEmail={userEmail}
        userDisplayName={userDisplayName}
        userPhotoUrl={userPhotoUrl}
        onLoginGoogle={async () => {
          const user = await loginWithGoogle();
          if (user) {
            setUserId(user.uid);
            setIsAnonymous(user.isAnonymous);
            setUserEmail(user.email);
            setUserDisplayName(user.displayName);
            setUserPhotoUrl(user.photoURL);
            if (!user.isAnonymous) {
              setSignInWelcome({
                name: user.displayName || 'Google User',
                email: user.email || ''
              });
            }
          }
        }}
        onLogout={async () => {
          await logoutUser();
          setSignInWelcome(null);
        }}
      />

      {signInWelcome && (
        <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 pt-3">
          <div className="bg-emerald-950/50 border border-emerald-500/40 rounded-2xl px-4 py-3 flex items-center justify-between gap-3 text-xs text-emerald-200 shadow-lg">
            <div className="flex items-center space-x-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 flex-shrink-0" />
              <div>
                <strong className="text-white">Signed in as {signInWelcome.name}</strong>
                {signInWelcome.email && <span className="text-emerald-300 ml-1.5">({signInWelcome.email})</span>}
                <span className="block text-[11px] text-emerald-200/80">
                  Your Smart Vault is connected and syncing{quotaInfo.quotaMaxDocs ? ` (Plan Quota: ${quotaInfo.quotaMaxDocs.toLocaleString()} docs)` : ''}.
                </span>
              </div>
            </div>
            <button onClick={() => setSignInWelcome(null)} className="text-emerald-300 hover:text-white p-1" aria-label="Dismiss welcome">
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 pt-6">
        {activeTab === 'search' && (
          <ConversationalSearch
            documents={documents}
            isSyncing={isSyncing}
            onSelectDocument={(doc) => setSelectedDocument(doc)}
          />
        )}

        {activeTab === 'vault' && (
          <SmartVault
            documents={documents}
            isSyncing={isSyncing}
            onSelectDocument={(doc) => setSelectedDocument(doc)}
          />
        )}

        {activeTab === 'sync' && (
          <CloudSyncView
            userId={userId}
            isAnonymous={isAnonymous}
            userEmail={userEmail}
            userDisplayName={userDisplayName}
            userPhotoUrl={userPhotoUrl}
            totalDocs={documents.length}
            quotaMaxDocs={quotaInfo.quotaMaxDocs}
            activeTier={quotaInfo.activeTier}
            onLogout={async () => {
              await logoutUser();
              setSignInWelcome(null);
            }}
          />
        )}
      </main>

      {/* Official Compliant Footer */}
      <Footer />

      {/* Mobile Bottom Tab Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 bg-[#111827]/95 backdrop-blur-md border-t border-gray-800 z-40 px-6 py-2 flex items-center justify-around">
        <button
          onClick={() => setActiveTab('search')}
          className={`flex flex-col items-center space-y-1 ${
            activeTab === 'search' ? 'text-blue-400 font-bold' : 'text-gray-400'
          }`}
        >
          <Sparkles className="w-5 h-5" />
          <span className="text-[10px]">Ask AI</span>
        </button>
        <button
          onClick={() => setActiveTab('vault')}
          className={`flex flex-col items-center space-y-1 ${
            activeTab === 'vault' ? 'text-blue-400 font-bold' : 'text-gray-400'
          }`}
        >
          <Folder className="w-5 h-5" />
          <span className="text-[10px]">Vault</span>
        </button>
        <button
          onClick={() => setActiveTab('sync')}
          className={`flex flex-col items-center space-y-1 ${
            activeTab === 'sync' ? 'text-blue-400 font-bold' : 'text-gray-400'
          }`}
        >
          <Cloud className="w-5 h-5" />
          <span className="text-[10px]">Sync</span>
        </button>
      </nav>

      {/* Modals & Prompts */}
      {selectedDocument && (
        <DocumentInspectorModal
          key={selectedDocument.id}
          document={selectedDocument}
          onClose={() => setSelectedDocument(null)}
          onUpdate={(updated) => {
            setSelectedDocument(updated);
            setDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
          }}
        />
      )}

      <UploadModal
        userId={userId}
        isOpen={isUploadOpen}
        onClose={() => setIsUploadOpen(false)}
        onDocumentAdded={handleDocumentAdded}
      />

      {/* Native iOS Safari Home Screen Installation Guide */}
      <IosInstallPrompt />
    </div>
  );
};

export default App;

