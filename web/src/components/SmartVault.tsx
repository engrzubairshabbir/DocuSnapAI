import React, { useState, useMemo, useEffect } from 'react';
import { FileText, Pill, Calendar, Eye, ChevronLeft, ChevronRight } from 'lucide-react';
import { DocumentEntity, KeyEntities } from '../types.ts';
import { AdSenseBanner } from './AdSenseBanner.tsx';
import { getThumbBlob } from '../db/vaultDb.ts';

const PAGE_SIZE = 50;

interface Props {
  documents: DocumentEntity[];
  isSyncing?: boolean;
  onSelectDocument: (doc: DocumentEntity) => void;
}

const LazyVaultThumb: React.FC<{ doc: DocumentEntity }> = ({ doc }) => {
  const [thumbSrc, setThumbSrc] = useState<string | null>(doc.thumbnail_url || doc.cloud_storage_url || null);

  useEffect(() => {
    let active = true;
    const direct = doc.thumbnail_url || doc.cloud_storage_url || null;
    if (direct) {
      setThumbSrc(direct);
    } else if (doc.has_local_thumb) {
      getThumbBlob(doc.id).then((url) => {
        if (active && url) setThumbSrc(url);
      });
    }
    return () => {
      active = false;
    };
  }, [doc.id, doc.thumbnail_url, doc.cloud_storage_url, doc.has_local_thumb]);

  const isPdfDoc =
    doc.document_type === 'PDF Document' ||
    doc.title?.toLowerCase().endsWith('.pdf') ||
    thumbSrc?.toLowerCase().includes('.pdf') ||
    thumbSrc?.startsWith('data:application/pdf');

  if (isPdfDoc && thumbSrc?.startsWith('data:application/pdf')) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-gradient-to-br from-red-950/40 via-[#111827] to-red-950/20 p-4 text-center">
        <div className="w-12 h-12 rounded-xl bg-red-500/20 border border-red-500/40 flex items-center justify-center mb-2">
          <FileText className="w-6 h-6 text-red-400" />
        </div>
        <span className="text-xs font-bold text-gray-200 line-clamp-1">{doc.title}</span>
        <span className="text-[10px] text-red-400 font-mono mt-0.5">PDF Document</span>
      </div>
    );
  }

  if (thumbSrc) {
    return (
      <img
        src={thumbSrc}
        alt={doc.title}
        loading="lazy"
        decoding="async"
        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
      />
    );
  }

  return (
    <div className="w-full h-full flex items-center justify-center bg-gray-800/80">
      <FileText className="w-10 h-10 text-gray-600" />
    </div>
  );
};

export const SmartVault: React.FC<Props> = ({ documents, isSyncing = false, onSelectDocument }) => {
  const [selectedCat, setSelectedCat] = useState<string>('All');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);

  const categories = ['All', 'Medical', 'Receipts', 'Utility', 'Bank'];

  // Search/filter across 100% of synced documents regardless of UI pagination
  const filteredDocs = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return documents.filter((doc) => {
      const matchCat =
        selectedCat === 'All' ||
        (selectedCat === 'Medical' && doc.document_type === 'Medical Prescription') ||
        (selectedCat === 'Receipts' && doc.document_type === 'Expense Receipt') ||
        (selectedCat === 'Utility' && doc.document_type === 'Utility Bill') ||
        (selectedCat === 'Bank' && doc.document_type === 'Bank Slip');

      if (!matchCat) return false;
      if (!q) return true;

      return (
        doc.title?.toLowerCase().includes(q) ||
        doc.ai_summary?.toLowerCase().includes(q) ||
        doc.raw_ocr_text?.toLowerCase().includes(q) ||
        doc.searchable_tags_json?.toLowerCase().includes(q) ||
        doc.key_entities_json?.toLowerCase().includes(q)
      );
    });
  }, [documents, selectedCat, searchTerm]);

  // Reset to page 1 when category or search changes
  useEffect(() => {
    setCurrentPage(1);
  }, [selectedCat, searchTerm]);

  const totalPages = Math.max(1, Math.ceil(filteredDocs.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * PAGE_SIZE;
  const visibleDocs = useMemo(
    () => filteredDocs.slice(startIdx, startIdx + PAGE_SIZE),
    [filteredDocs, startIdx]
  );

  const goToPage = (page: number) => {
    setCurrentPage(Math.max(1, Math.min(page, totalPages)));
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-5">
      {/* Search & Category Filter Row */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center space-x-1.5 overflow-x-auto pb-1 scrollbar-none">
          {categories.map((cat) => {
            const active = selectedCat === cat;
            return (
              <button
                key={cat}
                onClick={() => setSelectedCat(cat)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-medium transition-all whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white shadow-md shadow-blue-500/20'
                    : 'bg-[#1F2937]/70 text-gray-400 hover:text-gray-200 hover:bg-[#1F2937]'
                }`}
              >
                {cat}
              </button>
            );
          })}
        </div>

        <input
          type="text"
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          placeholder="Filter by title, medicine or amount..."
          className="px-3.5 py-1.5 bg-[#111827] border border-gray-700/70 rounded-xl text-xs text-gray-200 placeholder-gray-500 focus:outline-none focus:border-blue-500 w-full md:w-64"
        />
      </div>

      {/* Status / Sync Info Bar */}
      {(isSyncing || filteredDocs.length > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-400 bg-[#111827]/60 border border-gray-800/80 rounded-xl px-3.5 py-2">
          <span>
            Showing <strong className="text-white">{filteredDocs.length === 0 ? 0 : startIdx + 1}–{Math.min(startIdx + PAGE_SIZE, filteredDocs.length)}</strong> of{' '}
            <strong className="text-white">{filteredDocs.length.toLocaleString()}</strong>{' '}
            {searchTerm.trim() ? 'matching ' : ''}documents
            {isSyncing && (
              <span className="ml-2 text-cyan-400 font-medium">
                (Syncing remaining vault in background: {documents.length.toLocaleString()} indexed...)
              </span>
            )}
          </span>
          {totalPages > 1 && (
            <span className="text-gray-500 font-mono">
              Page {safePage} / {totalPages}
            </span>
          )}
        </div>
      )}

      {/* Grid of Documents */}
      {filteredDocs.length === 0 ? (
        <div className="text-center py-16 bg-[#111827]/40 border border-gray-800 rounded-2xl">
          <FileText className="w-12 h-12 mx-auto text-gray-600 mb-3" />
          <p className="text-gray-400 font-medium text-sm">No documents found in this category</p>
          <p className="text-gray-600 text-xs mt-1">Upload a photo or sync from your iPhone or Android device</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {visibleDocs.map((doc) => {
            let entities: KeyEntities = {
              doctor_name: null,
              medicines: [],
              total_amount: null,
              vendor_or_hospital: null,
              date: ''
            };
            try {
              entities = JSON.parse(doc.key_entities_json);
            } catch (e) {
              // Ignore
            }

            const previewSrc = doc.thumbnail_url || doc.cloud_storage_url;
            const isPdfDoc = doc.document_type === 'PDF Document' ||
              doc.title?.toLowerCase().endsWith('.pdf') ||
              previewSrc?.toLowerCase().includes('.pdf') ||
              previewSrc?.startsWith('data:application/pdf');

            return (
              <div
                key={doc.id}
                onClick={() => onSelectDocument(doc)}
                className="bg-[#111827] border border-gray-800 hover:border-blue-500/50 rounded-2xl overflow-hidden group cursor-pointer transition-all hover:shadow-xl flex flex-col"
              >
                {/* Image / PDF Banner */}
                <div className="relative h-44 bg-gray-900 overflow-hidden">
                  <LazyVaultThumb doc={doc} />

                  <div className="absolute top-2.5 left-2.5 flex items-center space-x-1">
                    {isPdfDoc && (
                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded-md bg-red-600 text-white shadow-sm">
                        PDF
                      </span>
                    )}
                    <span
                      className={`text-[10px] font-bold px-2 py-0.5 rounded-md backdrop-blur-md ${
                        doc.document_type === 'Medical Prescription'
                          ? 'bg-emerald-500/80 text-white'
                          : doc.document_type === 'Utility Bill'
                          ? 'bg-blue-500/80 text-white'
                          : doc.document_type === 'Expense Receipt'
                          ? 'bg-amber-500/80 text-white'
                          : 'bg-gray-700/80 text-white'
                      }`}
                    >
                      {doc.document_type}
                    </span>
                  </div>

                  <div className="absolute top-2.5 right-2.5 p-1 rounded-full bg-black/50 text-emerald-400">
                    <span title="Synced with Cloud" className="text-xs">✓</span>
                  </div>
                </div>

                {/* Details Section */}
                <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                  <div>
                    <h3 className="font-semibold text-gray-100 text-sm group-hover:text-blue-400 transition-colors line-clamp-1">
                      {doc.title}
                    </h3>
                    <p className="text-xs text-gray-400 line-clamp-2 mt-1 leading-relaxed">
                      {doc.ai_summary}
                    </p>
                  </div>

                  {/* Highlights Bar */}
                  <div className="pt-2 border-t border-gray-800/80 flex items-center justify-between text-xs">
                    {entities.total_amount ? (
                      <span className="font-bold text-amber-400 flex items-center space-x-1">
                        <span>Total: {entities.total_amount.toLocaleString()}</span>
                      </span>
                    ) : entities.medicines.length > 0 ? (
                      <span className="font-medium text-emerald-400 flex items-center space-x-1 truncate max-w-[180px]">
                        <Pill className="w-3.5 h-3.5 inline mr-1 flex-shrink-0" />
                        <span className="truncate">{entities.medicines[0]}</span>
                      </span>
                    ) : (
                      <span className="text-gray-500 flex items-center space-x-1">
                        <Calendar className="w-3.5 h-3.5" />
                        <span>{doc.date_detected}</span>
                      </span>
                    )}

                    <span className="text-blue-400 font-medium group-hover:underline flex items-center space-x-1">
                      <Eye className="w-3 h-3" />
                      <span>Inspect</span>
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 py-4">
          <button
            onClick={() => goToPage(safePage - 1)}
            disabled={safePage <= 1}
            className="px-4 py-2 bg-[#1F2937] hover:bg-[#253245] disabled:opacity-40 border border-gray-700 text-xs font-semibold text-gray-200 rounded-xl flex items-center space-x-1 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
            <span>Previous 50</span>
          </button>
          <span className="text-xs text-gray-300 font-mono px-2">
            Page {safePage} of {totalPages}
          </span>
          <button
            onClick={() => goToPage(safePage + 1)}
            disabled={safePage >= totalPages}
            className="px-4 py-2 bg-[#1F2937] hover:bg-[#253245] disabled:opacity-40 border border-gray-700 text-xs font-semibold text-gray-200 rounded-xl flex items-center space-x-1 transition-colors"
          >
            <span>Next 50</span>
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* AdSense Responsive Display Unit */}
      <AdSenseBanner slot="1062617259" format="auto" />
    </div>
  );
};

