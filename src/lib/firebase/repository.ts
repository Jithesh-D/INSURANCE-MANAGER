import { FieldPath } from 'firebase-admin/firestore';
import { v4 as uuidv4 } from 'uuid';
import { getBucket, getDb } from './admin';

function db() {
  return getDb();
}

const COLLECTIONS = {
  agents: 'agents',
  claimItems: 'claim_items',
  claimStatusHistory: 'claim_status_history',
  claims: 'claims',
  companies: 'insurance_companies',
  documentRequests: 'document_requests',
  notifications: 'notifications',
  reviewNotes: 'review_notes',
} as const;

const DEFAULT_COMPANIES = [
  { name: 'ICICI Lombard', code: 'ICICI' },
  { name: 'HDFC ERGO', code: 'HDFC' },
  { name: 'Star Health Insurance', code: 'STAR' },
  { name: 'Care Health Insurance', code: 'CARE' },
  { name: 'Max Bupa Health Insurance', code: 'MAX' },
  { name: 'Bajaj Allianz', code: 'BAJAJ' },
  { name: 'Niva Bupa', code: 'NIVA' },
  { name: 'PolicyBazaar', code: 'POLICY' },
  { name: 'Acko General Insurance', code: 'ACKO' },
  { name: 'Digit Insurance', code: 'DIGIT' },
];

function now() {
  return new Date().toISOString();
}

function sortByCreatedAtDesc<T extends { created_at?: string }>(items: T[]) {
  return [...items].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
}

function sortByCreatedAtAsc<T extends { created_at?: string }>(items: T[]) {
  return [...items].sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));
}

export function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

async function listCollection<T>(name: string): Promise<T[]> {
  const snapshot = await db().collection(name).get();
  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as T[];
}

export async function ensureSeededCompanies() {
  const snapshot = await db().collection(COLLECTIONS.companies).limit(1).get();
  if (!snapshot.empty) {
    return;
  }

  const batch = db().batch();
  const createdAt = now();

  DEFAULT_COMPANIES.forEach((company) => {
    const id = uuidv4();
    const ref = db().collection(COLLECTIONS.companies).doc(id);
    batch.set(ref, {
      id,
      name: company.name,
      code: company.code,
      is_active: true,
      created_at: createdAt,
      updated_at: createdAt,
    });
  });

  await batch.commit();
}

export async function listCompanies() {
  await ensureSeededCompanies();
  const companies = await listCollection<any>(COLLECTIONS.companies);
  return [...companies].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
}

export async function getCompanyById(companyId: string) {
  const doc = await db().collection(COLLECTIONS.companies).doc(companyId).get();
  return doc.exists ? ({ id: doc.id, ...doc.data() } as any) : null;
}

export async function findCompanyByIdentifier(identifier: string) {
  const companies = await listCompanies();
  const normalized = identifier.trim().toLowerCase();

  return (
    companies.find((company) => company.id === identifier) ||
    companies.find((company) => (company.code || '').toLowerCase() === normalized) ||
    companies.find((company) => (company.name || '').toLowerCase().includes(normalized)) ||
    null
  );
}

export async function createClaim(data: Record<string, any>) {
  const id = uuidv4();
  const claim = { id, ...data };
  await db().collection(COLLECTIONS.claims).doc(id).set(claim);
  return claim;
}

export async function updateClaim(claimId: string, data: Record<string, any>) {
  await db().collection(COLLECTIONS.claims).doc(claimId).set(data, { merge: true });
  return getClaimById(claimId);
}

export async function getClaimById(claimId: string) {
  const doc = await db().collection(COLLECTIONS.claims).doc(claimId).get();
  return doc.exists ? ({ id: doc.id, ...doc.data() } as any) : null;
}

export async function findClaimByIdentifier(identifier: string) {
  if (isUuid(identifier)) {
    return getClaimById(identifier);
  }

  const claims = await listCollection<any>(COLLECTIONS.claims);
  return claims.find((claim) => claim.claim_number === identifier) || null;
}

export async function listClaims() {
  const claims = await listCollection<any>(COLLECTIONS.claims);
  return sortByCreatedAtDesc(claims);
}

export async function createClaimItems(items: Record<string, any>[]) {
  if (items.length === 0) {
    return [];
  }

  const batch = db().batch();
  const created = items.map((item) => {
    const id = item.id || uuidv4();
    const payload = { id, ...item };
    const ref = db().collection(COLLECTIONS.claimItems).doc(id);
    batch.set(ref, payload);
    return payload;
  });

  await batch.commit();
  return created;
}

export async function listClaimItemsByClaimId(claimId: string) {
  const snapshot = await db()
    .collection(COLLECTIONS.claimItems)
    .where('claim_id', '==', claimId)
    .get();

  return snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as any[];
}

export async function updateClaimItem(itemId: string, data: Record<string, any>) {
  await db().collection(COLLECTIONS.claimItems).doc(itemId).set(data, { merge: true });
}

export async function createStatusHistory(entry: Record<string, any>) {
  const id = uuidv4();
  const payload = { id, ...entry };
  await db().collection(COLLECTIONS.claimStatusHistory).doc(id).set(payload);
  return payload;
}

export async function listStatusHistoryByClaimId(claimId: string) {
  const snapshot = await db()
    .collection(COLLECTIONS.claimStatusHistory)
    .where('claim_id', '==', claimId)
    .get();

  return sortByCreatedAtDesc(
    snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as any[]
  );
}

export async function createNotification(entry: Record<string, any>) {
  const id = uuidv4();
  const payload = { id, created_at: now(), is_read: false, ...entry };
  await db().collection(COLLECTIONS.notifications).doc(id).set(payload);
  return payload;
}

export async function createOrUpdateAgentByEmail(data: {
  company_id?: string | null;
  email: string;
  name?: string | null;
  phone?: string | null;
}) {
  const snapshot = await db()
    .collection(COLLECTIONS.agents)
    .where('email', '==', data.email)
    .limit(1)
    .get();

  const updated_at = now();

  if (!snapshot.empty) {
    const doc = snapshot.docs[0];
    const agent = { id: doc.id, ...doc.data() } as any;
    const merged = {
      ...agent,
      name: data.name || agent.name || null,
      phone: data.phone || agent.phone || null,
      company_id: data.company_id || agent.company_id || null,
      updated_at,
    };

    await doc.ref.set(merged, { merge: true });
    return merged;
  }

  const id = uuidv4();
  const payload = {
    id,
    company_id: data.company_id || null,
    name: data.name || null,
    email: data.email,
    phone: data.phone || null,
    is_active: true,
    created_at: updated_at,
    updated_at,
  };

  await db().collection(COLLECTIONS.agents).doc(id).set(payload);
  return payload;
}

export async function getAgentsByIds(agentIds: string[]) {
  const ids = Array.from(new Set(agentIds.filter(Boolean)));
  if (ids.length === 0) {
    return {};
  }

  const chunkSize = 10;
  const docs: any[] = [];

  for (let index = 0; index < ids.length; index += chunkSize) {
    const chunk = ids.slice(index, index + chunkSize);
    const snapshot = await db()
      .collection(COLLECTIONS.agents)
      .where(FieldPath.documentId(), 'in', chunk)
      .get();

    docs.push(...snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })));
  }

  return docs.reduce<Record<string, any>>((acc, agent) => {
    acc[agent.id] = agent;
    return acc;
  }, {});
}

export async function createDocumentRequests(entries: Record<string, any>[]) {
  if (entries.length === 0) {
    return [];
  }

  const batch = db().batch();
  const created = entries.map((entry) => {
    const id = uuidv4();
    const payload = { id, ...entry };
    batch.set(db().collection(COLLECTIONS.documentRequests).doc(id), payload);
    return payload;
  });

  await batch.commit();
  return created;
}

export async function listDocumentRequestsByClaimId(claimId: string) {
  const snapshot = await db()
    .collection(COLLECTIONS.documentRequests)
    .where('claim_id', '==', claimId)
    .get();

  return sortByCreatedAtDesc(
    snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as any[]
  );
}

export async function getDocumentRequestForClaim(documentId: string, claimId: string) {
  const doc = await db().collection(COLLECTIONS.documentRequests).doc(documentId).get();
  if (!doc.exists) {
    return null;
  }

  const data = { id: doc.id, ...doc.data() } as any;
  return data.claim_id === claimId ? data : null;
}

export async function updateDocumentRequest(documentId: string, data: Record<string, any>) {
  await db().collection(COLLECTIONS.documentRequests).doc(documentId).set(data, { merge: true });
  return getDocumentRequest(documentId);
}

export async function getDocumentRequest(documentId: string) {
  const doc = await db().collection(COLLECTIONS.documentRequests).doc(documentId).get();
  return doc.exists ? ({ id: doc.id, ...doc.data() } as any) : null;
}

export async function createReviewNote(entry: Record<string, any>) {
  const id = uuidv4();
  const payload = { id, ...entry };
  await db().collection(COLLECTIONS.reviewNotes).doc(id).set(payload);
  return payload;
}

export async function listReviewNotesByClaimId(claimId: string) {
  const snapshot = await db()
    .collection(COLLECTIONS.reviewNotes)
    .where('claim_id', '==', claimId)
    .get();

  return sortByCreatedAtDesc(
    snapshot.docs.map((doc) => ({ id: doc.id, ...doc.data() })) as any[]
  );
}

export async function uploadBuffer(params: {
  buffer: Buffer;
  contentType: string;
  destination: string;
}) {
  const bucket = getBucket();
  const file = bucket.file(params.destination);

  await file.save(params.buffer, {
    contentType: params.contentType,
    resumable: false,
    metadata: {
      contentType: params.contentType,
    },
  });

  const [publicUrl] = await file.getSignedUrl({
    action: 'read',
    expires: '2500-01-01',
  });

  return {
    path: params.destination,
    publicUrl,
  };
}

export async function hydrateClaim(claim: any) {
  const [company, claim_items, document_requests, review_notes, claim_status_history] =
    await Promise.all([
      getCompanyById(claim.company_id),
      listClaimItemsByClaimId(claim.id),
      listDocumentRequestsByClaimId(claim.id),
      listReviewNotesByClaimId(claim.id),
      listStatusHistoryByClaimId(claim.id),
    ]);

  const agentsById = await getAgentsByIds(review_notes.map((note) => note.agent_id));

  return {
    ...claim,
    insurance_companies: company,
    claim_items: sortByCreatedAtAsc(claim_items),
    document_requests,
    review_notes: review_notes.map((note) => ({
      ...note,
      agents: note.agent_id
        ? {
            name: agentsById[note.agent_id]?.name || null,
            email: agentsById[note.agent_id]?.email || null,
          }
        : null,
    })),
    claim_status_history,
  };
}
