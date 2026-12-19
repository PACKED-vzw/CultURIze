/**
 * @file Helpers that make untrusted or sensitive text safe to show or store
 */

const htmlEntities: { [character: string]: string } = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
};

/**
 * Escapes text for use in HTML element content and quoted attributes.
 * The contents of a CSV file are not trusted: our windows can use the node.js API.
 */
export function escapeHTML(text: string): string {
    return text.replace(/[&<>"']/g, (character) => htmlEntities[character]);
}

/**
 * Hides the password or token in URLs of the form https://user:token@host
 */
export function redactCredentials(text: string): string {
    return text.replace(/(https?:\/\/[^\s:@/]*:)[^\s@/]+@/gi, "$1***@");
}
