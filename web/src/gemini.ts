import { GoogleGenerativeAI } from '@google/generative-ai';
import { DocumentEntity } from './types.ts';
import { auth, ensureAuthUser, FUNCTIONS_BASE_URL } from './firebase.ts';

const apiKey = import.meta.env.VITE_GEMINI_API_KEY || '';
const genAI = apiKey ? new GoogleGenerativeAI(apiKey) : null;

export interface AnalysisOutput {
  document_type: 'Medical Prescription' | 'Expense Receipt' | 'Utility Bill' | 'Bank Slip' | 'General Document';
  title: string;
  summary: string;
  raw_ocr: string;
  key_entities: {
    doctor_name: string | null;
    medicines: string[];
    total_amount: number | null;
    vendor_or_hospital: string | null;
    date: string;
  };
  searchable_tags: string[];
}

export async function analyzeDocumentWithGemini(
  base64Data: string,
  mimeType: string
): Promise<AnalysisOutput> {
  let backendFailureReason: string | null = null;

  // 1. Prefer Secure Backend Gemini Vision (no API keys in client bundle)
  try {
    const user = auth.currentUser || (await ensureAuthUser());
    if (user) {
      const token = await user.getIdToken();
      const resp = await fetch(`${FUNCTIONS_BASE_URL}/aiVisionExtract`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          imageBase64: base64Data,
          mimeType,
          targetLanguage: navigator.language || 'English'
        })
      });
      if (resp.ok) {
        const raw = await resp.json();
        const data = raw?.result || raw;
        const rawOcr = (data?.raw_ocr || '').trim();
        if (!rawOcr && !data?.summary) {
          throw new Error('NO_TEXT_DETECTED');
        }
        return {
          document_type: data.document_type || 'General Document',
          title: data.title || 'Scanned Document',
          summary: data.summary || '',
          raw_ocr: rawOcr,
          key_entities: data.key_entities || {
            doctor_name: null,
            medicines: [],
            total_amount: null,
            vendor_or_hospital: null,
            date: new Date().toISOString().split('T')[0]
          },
          searchable_tags: Array.isArray(data.searchable_tags) ? data.searchable_tags : ['scanned']
        };
      } else {
        const errBody = await resp.json().catch(() => ({}));
        backendFailureReason = errBody?.message || errBody?.error || `HTTP ${resp.status}`;
      }
    }
  } catch (backendErr: any) {
    if (backendErr?.message === 'NO_TEXT_DETECTED') {
      throw new Error('No readable text was detected in this document. Please retry with a clearer photo.');
    }
    console.warn('Backend Vision skipped:', backendErr);
    backendFailureReason = backendErr?.message || 'Backend Vision unreachable';
  }

  // 2. Fallback to configured client Gemini API key (if present)
  if (!genAI) {
    throw new Error(
      backendFailureReason
        ? `OCR failed (${backendFailureReason}). Please tap Retry OCR.`
        : 'OCR service unavailable. Please check your connection and tap Retry OCR.'
    );
  }

  const model = genAI.getGenerativeModel({
    model: 'gemini-3.8-flash',
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.2
    }
  });

  const prompt = `
    You are an expert international document analyzer for DocuSnap AI (Bill & Rx Finder).
    Read the attached document image in ANY language (English, Japanese, Korean, Arabic, Urdu, Spanish, etc.).
    Extract all readable text, identify the document type, summarize it, and pull out key entities.
    If the image contains no readable text, return "raw_ocr": "" and "summary": "".

    Return ONLY a JSON object strictly matching this schema:
    {
      "document_type": "Medical Prescription | Expense Receipt | Utility Bill | Bank Slip | General Document",
      "title": "Short descriptive title (e.g., Tokyo Market Receipt or City Electric Utility Bill)",
      "summary": "1-2 sentence conversational summary",
      "raw_ocr": "Full transcription of all text detected in the document",
      "key_entities": {
        "doctor_name": "string or null",
        "medicines": ["string"],
        "total_amount": 120.50 or null,
        "vendor_or_hospital": "string or null",
        "date": "YYYY-MM-DD"
      },
      "searchable_tags": ["tag1", "tag2"]
    }
  `;

  const imagePart = {
    inlineData: {
      data: base64Data,
      mimeType: mimeType
    }
  };

  const result = await model.generateContent([prompt, imagePart]);
  const text = result.response.text();
  const parsed = JSON.parse(text) as AnalysisOutput;

  if (!parsed.raw_ocr?.trim() && !parsed.summary?.trim()) {
    throw new Error('No readable text was detected in this document. Please retry with a clearer photo.');
  }

  return parsed;
}

export async function answerQueryWithGemini(
  query: string,
  documents: DocumentEntity[]
): Promise<string> {
  // 1. Try Secure Backend Multilingual Search
  try {
    const user = auth.currentUser || (await ensureAuthUser());
    if (user && documents.length > 0) {
      const token = await user.getIdToken();
      const resp = await fetch(`${FUNCTIONS_BASE_URL}/aiMultilingualSearch`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({
          query,
          uiLanguage: navigator.language || 'English',
          documents: documents.slice(0, 15).map((d) => ({
            id: d.id,
            title: d.title,
            document_type: d.document_type,
            date_detected: d.date_detected,
            ai_summary: d.ai_summary,
            key_entities_json: d.key_entities_json,
            raw_ocr_text: d.raw_ocr_text.slice(0, 600)
          }))
        })
      });
      if (resp.ok) {
        const data = await resp.json();
        if (data.answer) return data.answer;
      }
    }
  } catch (backendErr) {
    console.warn('Backend multilingual search skipped, using local summary:', backendErr);
  }

  if (!genAI) {
    const first = documents[0];
    return first
      ? `Matched in your vault (${documents.length} doc${documents.length > 1 ? 's' : ''}): **${first.title}**. ${first.ai_summary}`
      : 'No matching document found in your Smart Vault.';
  }

  try {
    const model = genAI.getGenerativeModel({
      model: 'gemini-3.8-flash',
      generationConfig: { temperature: 0.3 }
    });

    const context = documents.slice(0, 5).map((d, i) => `
      --- DOC ${i + 1} (${d.document_type}) ---
      Title: ${d.title}
      Date: ${d.date_detected}
      Summary: ${d.ai_summary}
      Entities: ${d.key_entities_json}
      Raw OCR: ${d.raw_ocr_text.slice(0, 500)}
    `).join('\n\n');

    const prompt = `
      You are DocuSnap AI, a helpful personal document assistant.
      Answer the user's question accurately in the SAME language as the user's question based strictly on the scanned documents below.
      If the answer is not in the documents, state that politely. Keep it concise, bolding key amounts, dates, or medicine names.

      USER QUESTION: "${query}"

      VAULT DOCUMENTS:
      ${context}
    `;

    const result = await model.generateContent(prompt);
    return result.response.text();
  } catch (e) {
    console.error('Gemini query answering failed:', e);
    const first = documents[0];
    return first
      ? `Found matching document: **${first.title}** (${first.date_detected}). ${first.ai_summary}`
      : 'Could not find a matching document in your vault.';
  }
}
