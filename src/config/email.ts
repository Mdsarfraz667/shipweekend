/** Form field `source` that tells /api/unsubscribe the POST came from the confirm page, not a mail provider. */
export const UNSUBSCRIBE_PAGE_SOURCE = "page";

/** How long one email may take to hand to the provider. After that it is logged as failed and the next one goes. */
export const SEND_TIMEOUT_MS = 10_000;
