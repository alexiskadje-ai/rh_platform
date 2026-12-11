/** Constantes partagées client/serveur du chatbot (le prompt et les outils restent dans config.ts). */

export const MAX_HISTORY_MESSAGES = 12;
export const MAX_MESSAGE_LENGTH = 800;
export const MAX_REPLY_LENGTH = 1200;
export const MAX_PUBLIC_CONTEXT_LENGTH = 6000;

export const CHATBOT_GREETING =
  "Bonjour 👋 Je suis l'assistant PES-RH. Posez-moi vos questions sur les candidatures, la création de compte, les formations en ligne ou la boutique numérique.";

export const CHATBOT_ERROR_MESSAGE =
  "Une erreur est survenue de mon côté. Réessayez dans un instant, ou écrivez-nous via la page Contact.";
