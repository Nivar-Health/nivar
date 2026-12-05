/**
 * Customer booking and sign-in are still in development; the public site books by WhatsApp, call
 * or callback either way. Set NEXT_PUBLIC_BOOKING_ENABLED=false to hide its "Log in" links and send
 * /login and /app back to the home page. Inlined at build time, so a change needs a rebuild.
 */
export const bookingEnabled = process.env.NEXT_PUBLIC_BOOKING_ENABLED !== "false";

/**
 * Demo aids: the demo accounts on the sign-in pages, the demo one-time code, the simulated nurse
 * drive and the prefilled test card. They stay on while the product is being shown and tested. Set
 * NEXT_PUBLIC_DEMO_MODE=false at launch to hide them from patients and staff. Inlined at build time.
 */
export const demoMode = process.env.NEXT_PUBLIC_DEMO_MODE !== "false";

/**
 * Online prepayment (Razorpay UPI / Card / Netbanking) at checkout. Defaults to false — Pay at
 * Visit only (UPI QR or cash collected when the nurse arrives) until live Razorpay credentials are
 * configured. Set NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT=true to re-enable the online checkout option.
 * Inlined at build time, so a change needs a rebuild.
 */
export const onlinePaymentEnabled = process.env.NEXT_PUBLIC_ENABLE_ONLINE_PAYMENT === "true";

/**
 * Camp-First Pilot Mode for society health camps (starting with Salarpuria Sanctity).
 * When true (default on this launch branch), society health camp pre-registration is the primary
 * live booking path while home-visit nurse/consult bookings show as "Launching Soon" with a
 * priority waitlist — preserving 100% of home-visit code for instant general-launch toggle via
 * NEXT_PUBLIC_CAMP_PILOT_MODE=false. Inlined at build time, so a change needs a rebuild.
 */
export const campPilotMode = process.env.NEXT_PUBLIC_CAMP_PILOT_MODE !== "false";

/**
 * Customer Mobile SMS OTP sign-in. Disabled by default while the SMS verification account is
 * being configured; customers sign in with Google and enter their mobile number right after
 * login. Set NEXT_PUBLIC_MOBILE_OTP_ENABLED=true to re-enable Mobile OTP login.
 */
export const mobileOtpEnabled = process.env.NEXT_PUBLIC_MOBILE_OTP_ENABLED === "true";
