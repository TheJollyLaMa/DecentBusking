// Deterministic language guess used only for DBusker's fixed (non-model) replies and a one-line
// hint to the model. English is the default; other languages are still answered by the model.
const set = text => new Set(text.split(' '));
const markers = {
  fr: set('je il elle nous vous ils elles les des une du au aux et ou mais pour avec sans sur dans qui est sont suis ' +
    'comment pourquoi quand peux peut pouvez veux voudrais voulez aide aider bonjour merci oui pas ne ce cette ces mon ' +
    'ma mes notre votre quoi pourriez parle parles parlez francais francaise'),
  es: set('los las una unos unas del al y pero para con sin sobre quien es soy somos como porque cuando puedo puede ' +
    'pueden quiero quisiera ayuda ayudar hola gracias favor mi mis su sus nuestro esta este estos estas muy tambien donde ' +
    'cual cuales lo se necesito puedes ayudas hablo hablas habla espanol'),
  en: set('the and is are to of in for with how what can could would should i my you your do does want please hello ' +
    'thanks this that have has not about it its be an a we our'),
};
// Letters that only one of the languages uses; "e acute" is shared, so it is not counted.
const accents = { fr: /[àâçèêëîïôûùœ]/gu, es: /[ñ¿¡áíóú]/gu };
// French elision (j'ai, c'est, qu'il) needs its apostrophe, so identifiers and hex strings cannot trigger it.
const elision = /\b(?:j|c|qu|l|d|n|s|m|t)['’]\p{L}/giu;

const fold = text => text.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase();

// Match only a whole greeting or language check. A question after it still needs project evidence.
export function languageOpener(text) {
  const phrase = fold(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
    .replace(/^dbusker | dbusker$/g, '').replace(/ (?:svp|s il vous plait|please|por favor)$/, '');
  if (/^(?:bonjour|bonsoir|salut)$/.test(phrase)) return { language: 'fr', answer: 'Bonjour ! Comment puis-je vous aider ?' };
  if (phrase === 'hola') return { language: 'es', answer: '¡Hola! ¿En qué puedo ayudarte?' };

  const request = phrase.replace(/^(?:bonjour|bonsoir|salut|hola|hi|hello) (?:dbusker )?/, '');
  const french = request.replace(/^est ce que /, '')
    .replace(/^(?:tu |vous )?parle[sz]? (?:tu |vous )?|^(?:peux tu|pouvez vous) (?:me )?parler /, '');
  if (/^(?:en |le )?francaise?$/.test(french) ||
      /^(?:(?:do|can) you speak )?french$/.test(request)) {
    return { language: 'fr', answer: 'Oui, je parle français ! Comment puis-je vous aider ?' };
  }
  const spanish = request.replace(/^(?:tu |usted )?hablas? (?:tu |usted )?|^puedes hablar /, '');
  if (/^(?:en )?espanol$/.test(spanish) ||
      /^(?:(?:do|can) you speak )?spanish$/.test(request)) {
    return { language: 'es', answer: '¡Sí, hablo español! ¿En qué puedo ayudarte?' };
  }
  return null;
}

export function detectLanguage(text) {
  if (typeof text !== 'string') return 'en';
  const opener = languageOpener(text);
  if (opener) return opener.language;
  const tokens = fold(text).match(/[a-z]+/g) || [];
  const score = { en: 0, fr: 0, es: 0 };
  for (const token of tokens) for (const language of Object.keys(score)) if (markers[language].has(token)) score[language]++;
  const lowered = text.toLowerCase();
  for (const language of ['fr', 'es']) score[language] += Math.min(3, (lowered.match(accents[language]) || []).length) * 1.5;
  score.fr += Math.min(3, (lowered.match(elision) || []).length);
  const [best, runnerUp] = Object.entries(score).sort((a, b) => b[1] - a[1]);
  return best[0] !== 'en' && best[1] >= 2 && best[1] > runnerUp[1] ? best[0] : 'en';
}

// A very short follow-up ("oui", "gracias, ¿y luego?") carries too little text to detect, so it inherits
// the language of the visitor's previous message.
export function conversationLanguage(text, history = []) {
  const language = detectLanguage(text);
  if (language !== 'en' || (String(text).match(/\p{L}+/gu) || []).length >= 6) return language;
  const previous = history.filter(item => item.role === 'user').at(-1)?.content;
  return detectLanguage(previous);
}

export const UNKNOWN_ANSWER = {
  en: {
    steward: "I don't know that one yet. I've noted the question for the steward. Meanwhile, try the public newcomer guide or ask the community.",
    plain: "I don't know that one yet. Try the public newcomer guide or ask the community.",
  },
  fr: {
    steward: "Je ne connais pas encore la réponse. J'ai noté la question pour le steward. En attendant, jette un œil au guide public pour les nouveaux ou demande à la communauté.",
    plain: "Je ne connais pas encore la réponse. Jette un œil au guide public pour les nouveaux ou demande à la communauté.",
  },
  es: {
    steward: "Todavía no sé la respuesta. Anoté la pregunta para el steward. Mientras tanto, mira la guía pública para recién llegados o pregunta a la comunidad.",
    plain: "Todavía no sé la respuesta. Mira la guía pública para recién llegados o pregunta a la comunidad.",
  },
};

export const unknownAnswer = (language, captured) => UNKNOWN_ANSWER[language]?.[captured ? 'steward' : 'plain'] ||
  UNKNOWN_ANSWER.en[captured ? 'steward' : 'plain'];

// Names the language so the model keeps answering in it even though the evidence is English.
export const languageNote = language => ({ fr: 'The visitor is writing in French.', es: 'The visitor is writing in Spanish.' })[language] || '';
