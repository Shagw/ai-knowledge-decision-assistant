/**
 * System 1 model — CLASSIFICATION decision: "what type of question is this?"
 *
 * A multinomial Naive Bayes classifier trained (at startup, in ~1 ms) on a small
 * labelled corpus. It is fast, deterministic, explainable, costs nothing per call,
 * and runs in parallel with retrieval — no LLM is needed to route a question.
 *
 * Labels:
 *   direct_info  – a fact lookup ("what is the deadline?")
 *   policy       – what a rule allows / forbids
 *   procedural   – how to do something, steps
 *   decision     – multi-condition eligibility / applicability about the asker's situation
 *   comparison   – differences between two or more things
 */

export const LABELS = ['direct_info', 'policy', 'procedural', 'decision', 'comparison'];

const TRAINING = {
  direct_info: [
    'what is the deadline for scholarship applications',
    'when does the spring semester start',
    'how much is the merit scholarship worth',
    'what is the amount of the travel allowance',
    'who is the contact person for hr',
    'how many days of annual leave do employees get',
    'what is the office address',
    'what is the minimum gpa mentioned in the rules',
    'what are the office hours of the financial aid office',
    'what is the per diem for international travel',
    'how long is the probation period',
    'what is the maximum hostel fee',
  ],
  policy: [
    'is it allowed to work remotely from another country',
    'what is the policy on late submission',
    'are pets allowed in the hostel',
    'what happens if i break the code of conduct',
    'can employees carry forward unused leave',
    'is alcohol allowed on campus',
    'what are the rules for claiming expenses',
    'is there a penalty for late fee payment',
    'what does the policy say about overtime',
    'are scholarships taxable under the rules',
    'what is prohibited under the expense policy',
    'can scholarships be revoked',
  ],
  procedural: [
    'how do i apply for the merit scholarship',
    'what are the steps to request leave',
    'how can i submit an expense claim',
    'what is the process to appeal a decision',
    'how do i renew my scholarship',
    'what documents do i need to submit for the application',
    'how to request remote work approval',
    'where do i send my reimbursement receipts',
    'what is the procedure for reporting harassment',
    'how do i register for hostel accommodation',
    'walk me through the onboarding process',
    'how do i apply for parental leave',
  ],
  decision: [
    'am i eligible for the merit scholarship with a gpa of 3.6 in my second year',
    'i am a third year student with gpa 3.8 and a sports scholarship can i get the merit scholarship',
    'can i claim parental leave if i joined 4 months ago',
    'i have worked here for 2 years am i eligible for sabbatical',
    'do i qualify for remote work if i am on probation',
    'my gpa is 3.2 and i am in first year do i qualify',
    'which scholarship category applies to me given my family income of 40000',
    'i spent 120 dollars on dinner with a client will it be reimbursed',
    'given my situation am i entitled to the allowance',
    'i am a full time employee with 3 years tenure which leave plan applies to me',
    'would i qualify if my grades are 85 percent and i already have another scholarship',
    'i want to work remotely 4 days a week and i am a manager is that allowed for me',
    'can i get both the need based and merit scholarship if my income is 30000 and gpa 3.7',
    'check whether i meet the requirements',
  ],
  comparison: [
    'what is the difference between merit and need based scholarships',
    'compare annual leave and sick leave',
    'how does the domestic travel policy differ from international travel',
    'which is better the hostel or off campus housing',
    'merit scholarship vs sports scholarship',
    'what are the differences between full time and part time employee benefits',
    'compare the eligibility criteria of the two scholarships',
    'how do remote and hybrid work arrangements differ',
    'contrast the rules for undergraduate and postgraduate students',
    'is the sports scholarship larger than the merit scholarship',
  ],
};

const FIRST_PERSON = new Set(['i', 'im', 'my', 'me', 'mine', 'myself']);

/** Classifier features keep function words (they carry intent) and add a few engineered features. */
export function features(text) {
  const raw = String(text).toLowerCase().replace(/[’']/g, '');
  const toks = raw.match(/[a-z]+|\d+(\.\d+)?/g) || [];
  const f = toks.map((t) => (/^\d/.test(t) ? '__num__' : t));
  if (toks.some((t) => FIRST_PERSON.has(t))) f.push('__first_person__');
  if (/\d/.test(raw) && toks.some((t) => FIRST_PERSON.has(t))) f.push('__personal_numbers__', '__personal_numbers__');
  if (/\b(vs\.?|versus|differ|difference|compare|compared|contrast)\b/.test(raw)) f.push('__compare__', '__compare__');
  if (/^(how (do|can|to|should)|what (are the )?steps|walk me)/.test(raw)) f.push('__howto__');
  if (/\b(eligible|qualify|entitled|apply to me|meet the)\b/.test(raw)) f.push('__eligibility__');
  return f;
}

function train(data) {
  const counts = {};
  const totals = {};
  const priors = {};
  const vocab = new Set();
  const n = Object.values(data).reduce((s, arr) => s + arr.length, 0);
  for (const [label, examples] of Object.entries(data)) {
    counts[label] = new Map();
    totals[label] = 0;
    priors[label] = Math.log(examples.length / n);
    for (const ex of examples) {
      for (const f of features(ex)) {
        counts[label].set(f, (counts[label].get(f) || 0) + 1);
        totals[label]++;
        vocab.add(f);
      }
    }
  }
  return { counts, totals, priors, vocabSize: vocab.size };
}

const model = train(TRAINING);

/**
 * @returns {{label:string, confidence:number, distribution:Record<string,number>, model:string}}
 */
export function classifyQuestion(text) {
  const f = features(text);
  const logp = {};
  for (const label of LABELS) {
    let s = model.priors[label];
    for (const t of f) {
      s += Math.log(((model.counts[label].get(t) || 0) + 1) / (model.totals[label] + model.vocabSize));
    }
    logp[label] = s;
  }
  const max = Math.max(...Object.values(logp));
  const exps = Object.fromEntries(LABELS.map((l) => [l, Math.exp(logp[l] - max)]));
  const z = Object.values(exps).reduce((a, b) => a + b, 0);
  const distribution = Object.fromEntries(LABELS.map((l) => [l, Number((exps[l] / z).toFixed(4))]));
  const label = LABELS.reduce((a, b) => (distribution[b] > distribution[a] ? b : a));
  return { label, confidence: distribution[label], distribution, model: 'naive-bayes@v1' };
}
