import React, { useState, useEffect } from 'react';
import { Search, Sparkles, FileText, ArrowRight, Clock } from 'lucide-react';
import { DocumentEntity } from '../types.ts';
import { answerQueryWithGemini } from '../gemini.ts';
import { AdSenseBanner } from './AdSenseBanner.tsx';
import { getThumbBlob } from '../db/vaultDb.ts';

const SEARCH_PAGE_SIZE = 50;

interface Props {
  documents: DocumentEntity[];
  isSyncing?: boolean;
  onSelectDocument: (doc: DocumentEntity) => void;
}

const LazySearchThumb: React.FC<{ doc: DocumentEntity }> = ({ doc }) => {
  const [src, setSrc] = useState<string | null>(doc.thumbnail_url || doc.cloud_storage_url || null);
  useEffect(() => {
    let active = true;
    const direct = doc.thumbnail_url || doc.cloud_storage_url || null;
    if (direct) {
      setSrc(direct);
    } else if (doc.has_local_thumb) {
      getThumbBlob(doc.id).then((url) => {
        if (active && url) setSrc(url);
      });
    }
    return () => {
      active = false;
    };
  }, [doc.id, doc.thumbnail_url, doc.cloud_storage_url, doc.has_local_thumb]);

  if (src) {
    return (
      <img
        src={src}
        alt={doc.title}
        loading="lazy"
        decoding="async"
        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
      />
    );
  }
  const badgeColor =
    doc.document_type === 'Medical Prescription'
      ? 'from-emerald-900/60 to-emerald-950/90 text-emerald-300 border-emerald-500/30'
      : doc.document_type === 'Expense Receipt'
      ? 'from-amber-900/60 to-amber-950/90 text-amber-300 border-amber-500/30'
      : doc.document_type === 'Utility Bill'
      ? 'from-blue-900/60 to-blue-950/90 text-blue-300 border-blue-500/30'
      : 'from-cyan-900/50 to-slate-900 text-cyan-300 border-cyan-500/30';

  return (
    <div className={`w-full h-full bg-gradient-to-br ${badgeColor} flex flex-col items-center justify-center p-1 text-center`}>
      <FileText className="w-5 h-5 mb-0.5 opacity-90" />
      <span className="text-[8px] font-bold uppercase tracking-tight leading-none line-clamp-1">
        {doc.document_type.split(' ')[0]}
      </span>
    </div>
  );
};

export const ConversationalSearch: React.FC<Props> = ({ documents, isSyncing = false, onSelectDocument }) => {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [aiAnswer, setAiAnswer] = useState<string | null>(null);
  const [matchedDocs, setMatchedDocs] = useState<DocumentEntity[]>([]);
  const [visibleResults, setVisibleResults] = useState<number>(SEARCH_PAGE_SIZE);
  const [searchedCount, setSearchedCount] = useState<number>(0);

  const exampleQueries = [
    "What medicine was prescribed for stomach relief?",
    "東京マーケットの領収書の合計金額はいくらですか？",
    "How much was last month's electricity bill?",
    "Show total on latest grocery receipt"
  ];

  const handleSearch = async (searchQuery: string) => {
    if (!searchQuery.trim()) return;
    setLoading(true);
    setAiAnswer(null);
    setSearchedCount(documents.length);

    // Filter documents locally across Latin and multi-script tokens
    const qLower = searchQuery.toLowerCase().trim();
    const tokens = qLower.split(/[\s、。?!！？]+/).filter((t) => t.length >= 2);
    const filtered = documents.filter((doc) => {
      const haystack = `${doc.title}\n${doc.raw_ocr_text}\n${doc.ai_summary}\n${doc.searchable_tags_json}\n${doc.key_entities_json}`.toLowerCase();
      if (haystack.includes(qLower)) return true;
      return tokens.some((tok) => haystack.includes(tok));
    });

    if (filtered.length > 0) {
      setMatchedDocs(filtered);
      setVisibleResults(SEARCH_PAGE_SIZE);
      try {
        const answer = await answerQueryWithGemini(searchQuery, filtered);
        setAiAnswer(answer);
      } catch (e) {
        console.error(e);
        setAiAnswer("Retrieved matching documents below.");
      } finally {
        setLoading(false);
      }
    } else {
      setMatchedDocs([]);
      setLoading(false);
      if (documents.length === 0) {
        setAiAnswer(`Your Smart Vault has 0 documents synced from your phone yet. Please open DocuSnap AI on your mobile phone -> go to Settings -> tap "Push All Docs" to sync all gallery documents here.`);
      } else {
        setAiAnswer(`No documents matched "${searchQuery}" in your vault of ${documents.length} document(s). Try searching for other keywords from your receipts or bills.`);
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleSearch(query);
    }
  };

  return (
    <div className="space-y-6">
      {/* Remote Phone Vault Connected Banner */}
      <div className="bg-gradient-to-r from-blue-900/30 via-cyan-950/20 to-purple-900/30 border border-cyan-500/30 rounded-2xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-[0_0_20px_rgba(0,245,255,0.1)]">
        <div className="flex items-center space-x-3">
          <div className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
          <div>
            <span className="text-xs font-bold text-white flex items-center space-x-1.5">
              <span>Remote Phone Smart Vault Connected</span>
              <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-1.5 py-0.5 rounded-md font-mono">
                {isSyncing
                  ? `SYNCING (${documents.length.toLocaleString()} Docs)`
                  : `LIVE SYNC (${documents.length.toLocaleString()} Docs)`}
              </span>
            </span>
            <p className="text-[11px] text-gray-400">Search all OCR text, prescriptions & bills indexed on your phone from any browser.</p>
          </div>
        </div>
        <a
          href="https://play.google.com/store/apps/details?id=com.docusnap.ai"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center space-x-2.5 px-3 py-1.5 bg-[#090D16] hover:bg-[#121B2C] border border-cyan-500/40 hover:border-cyan-400 rounded-xl transition-all shadow-md group whitespace-nowrap self-stretch sm:self-auto justify-center"
          title="Download DocuSnap AI from Google Play Store"
        >
          <svg className="w-4 h-4 flex-shrink-0" viewBox="0 0 24 24" fill="none">
            <path d="M3.6 1.8L13.8 12 3.6 22.2C3.2 21.8 3 21.2 3 20.4V3.6C3 2.8 3.2 2.2 3.6 1.8Z" fill="#2196F3"/>
            <path d="M17.2 8.6L13.8 12L17.2 15.4L21.3 13.1C22.2 12.6 22.2 11.4 21.3 10.9L17.2 8.6Z" fill="#FFC107"/>
            <path d="M3.6 1.8C4.1 1.4 4.8 1.4 5.5 1.8L17.2 8.6L13.8 12L3.6 1.8Z" fill="#4CAF50"/>
            <path d="M13.8 12L17.2 15.4L5.5 22.2C4.8 22.6 4.1 22.6 3.6 22.2L13.8 12Z" fill="#F44336"/>
          </svg>
          <div className="flex flex-col text-left leading-none">
            <span className="text-[8px] text-gray-400 font-bold uppercase tracking-wider">GET IT ON</span>
            <span className="text-xs font-bold text-white group-hover:text-cyan-300 transition-colors">Google Play</span>
          </div>
        </a>
      </div>

      {/* Search Input Box */}
      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none text-blue-400">
          <Search className="w-5 h-5" />
        </div>
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything in any language: 'Prescription for stomach relief?' or '領収書の合計は？'..."
          className="w-full pl-11 pr-28 py-3.5 bg-[#111827] border border-gray-700/80 rounded-2xl text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 text-sm md:text-base shadow-lg transition-all"
        />
        <button
          onClick={() => handleSearch(query)}
          disabled={loading || !query.trim()}
          className="absolute right-2 top-2 bottom-2 px-4 bg-gradient-to-r from-blue-600 to-cyan-500 hover:from-blue-500 hover:to-cyan-400 disabled:opacity-50 text-white rounded-xl text-xs font-semibold flex items-center space-x-1.5 transition-all shadow-md"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Ask AI</span>
        </button>
      </div>

      {/* Suggested prompts chips */}
      <div className="flex items-center space-x-2 overflow-x-auto pb-1 scrollbar-none">
        <span className="text-xs text-gray-500 font-medium whitespace-nowrap">Try:</span>
        {exampleQueries.map((ex, idx) => (
          <button
            key={idx}
            onClick={() => {
              setQuery(ex);
              handleSearch(ex);
            }}
            className="text-xs text-gray-300 hover:text-white bg-[#1F2937]/70 hover:bg-[#1F2937] border border-gray-700/60 px-3 py-1.5 rounded-full whitespace-nowrap transition-colors"
          >
            {ex}
          </button>
        ))}
      </div>

      {/* Loading state */}
      {loading && (
        <div className="bg-[#111827] border border-gray-800 rounded-2xl p-6 text-center space-y-3">
          <div className="inline-block animate-spin text-cyan-400">
            <Sparkles className="w-7 h-7" />
          </div>
          <p className="text-sm text-gray-300">Searching your vault with Gemini Reasoning...</p>
        </div>
      )}

      {/* AI Conversational Answer Box */}
      {aiAnswer && !loading && (
        <div className="relative overflow-hidden bg-gradient-to-br from-[#131D33] to-[#0E1526] border border-blue-500/40 rounded-2xl p-5 shadow-xl">
          <div className="absolute top-0 right-0 w-48 h-48 bg-cyan-500/10 rounded-full blur-3xl pointer-events-none" />
          <div className="flex items-center justify-between text-cyan-400 text-xs font-bold uppercase tracking-wider mb-2">
            <div className="flex items-center space-x-2">
              <Sparkles className="w-4 h-4" />
              <span>AI Answer</span>
            </div>
            <span className="text-[10px] font-mono normal-case text-cyan-300/80 bg-cyan-950/60 border border-cyan-500/30 px-2 py-0.5 rounded-md">
              Searched {searchedCount.toLocaleString()} indexed doc{searchedCount === 1 ? '' : 's'}
              {isSyncing ? ' (more loading in background)' : ''}
            </span>
          </div>
          <div className="text-sm md:text-base text-gray-100 leading-relaxed whitespace-pre-line font-normal">
            {aiAnswer}
          </div>
        </div>
      )}

      {/* Matched Documents */}
      {matchedDocs.length > 0 && (
        <div className="space-y-3 pt-2">
          <h3 className="text-sm font-semibold text-gray-400 flex items-center justify-between">
            <span>Relevant Documents ({matchedDocs.length})</span>
            <span className="text-xs text-gray-500">Tap card to inspect details</span>
          </h3>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {matchedDocs.slice(0, visibleResults).map((doc) => (
              <div
                key={doc.id}
                onClick={() => onSelectDocument(doc)}
                className="bg-[#111827] hover:bg-[#161F33] border border-gray-800 hover:border-blue-500/40 rounded-xl p-3.5 cursor-pointer transition-all flex space-x-3.5 items-center group"
              >
                <div className="w-16 h-16 rounded-lg bg-gray-800 flex-shrink-0 overflow-hidden flex items-center justify-center border border-gray-700/50">
                  <LazySearchThumb doc={doc} />
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-400">
                      {doc.document_type}
                    </span>
                    <span className="text-[11px] text-gray-500 flex items-center space-x-1">
                      <Clock className="w-3 h-3" />
                      <span>{doc.date_detected}</span>
                    </span>
                  </div>
                  <h4 className="text-sm font-medium text-gray-100 truncate mt-1">
                    {doc.title}
                  </h4>
                  <p className="text-xs text-gray-400 line-clamp-1 mt-0.5">
                    {doc.ai_summary}
                  </p>
                </div>

                <ArrowRight className="w-4 h-4 text-gray-600 group-hover:text-blue-400 transition-colors flex-shrink-0" />
              </div>
            ))}
          </div>

          {visibleResults < matchedDocs.length && (
            <div className="flex justify-center pt-2">
              <button
                onClick={() => setVisibleResults((prev) => Math.min(prev + SEARCH_PAGE_SIZE, matchedDocs.length))}
                className="px-4 py-2 bg-[#1F2937] hover:bg-[#253245] border border-gray-700 text-xs font-semibold text-gray-200 rounded-xl transition-colors"
              >
                Load More Results ({visibleResults} of {matchedDocs.length})
              </button>
            </div>
          )}
        </div>
      )}

      {/* AdSense Responsive Unit for Web & PWA */}
      <AdSenseBanner slot="1062617259" format="auto" />
    </div>
  );
};

