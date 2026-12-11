// ==========================================================================
// Authentication, Session Guards, and Profile Management
// ==========================================================================

import { supabase } from "./supabaseClient.js";
import {
  clearFormErrors,
  formatDate,
  formatError,
  isValidEmail,
  setFieldError,
} from "./utils.js";
import {
  initAppShell,
  initTheme,
  setButtonLoading,
  showToast,
} from "./ui.js";

/**
 * Ensures an authenticated session exists; redirects to login.html otherwise.
 */
export async function requireAuth() {
  const { data, error } = await supabase.auth.getSession();
  if (error || !data?.session) {
    const next = encodeURIComponent(window.location.pathname.split("/").pop() || "dashboard.html");
    window.location.replace(`login.html?next=${next}`);
    return null;
  }

  const user = data.session.user;
  let profile;
  try {
    profile = await ensureProfile(user);
  } catch (err) {
    showToast(formatError(err, "Unable to load your profile."), "error");
    return null;
  }
  return { session: data.session, user, profile };
}

/**
 * Redirects already-signed-in users away from login/signup pages.
 */
export async function redirectIfAuthenticated() {
  const { data } = await supabase.auth.getSession();
  if (data?.session) {
    window.location.replace("dashboard.html");
    return true;
  }
  return false;
}

export async function ensureProfile(user) {
  if (!user) return null;
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (error) {
    throw error;
  }

  if (data) return data;

  const fallbackName =
    user.user_metadata?.full_name ||
    user.email?.split("@")[0] ||
    "Loan Officer";

  const { data: created, error: createError } = await supabase
    .from("profiles")
    .upsert(
      {
        id: user.id,
        full_name: fallbackName,
        email: user.email || "",
      },
      { onConflict: "id" }
    )
    .select("*")
    .maybeSingle();

  if (createError) throw createError;
  return created || { id: user.id, full_name: fallbackName, email: user.email };
}

export async function signOut(triggerBtn = null) {
  try {
    if (triggerBtn) setButtonLoading(triggerBtn, true, "Signing out...");
    const { error } = await supabase.auth.signOut();
    if (error) throw error;
    window.location.replace("login.html");
  } catch (err) {
    if (triggerBtn) setButtonLoading(triggerBtn, false);
    showToast(formatError(err, "Unable to sign out."), "error");
  }
}

// ==========================================================================
// Login Page Controller
// ==========================================================================
export async function initLoginPage() {
  initTheme();
  if (await redirectIfAuthenticated()) return;

  const loginForm = document.getElementById("login-form");
  const forgotToggle = document.getElementById("forgot-password-toggle");
  const forgotForm = document.getElementById("forgot-form");
  const backToLoginBtn = document.getElementById("back-to-login");
  const banner = document.getElementById("auth-banner");

  const showBanner = (msg, type = "error") => {
    if (!banner) return;
    banner.textContent = msg;
    banner.className = `alert-banner visible ${type}`;
  };

  const hideBanner = () => {
    if (!banner) return;
    banner.className = "alert-banner";
    banner.textContent = "";
  };

  forgotToggle?.addEventListener("click", (e) => {
    e.preventDefault();
    hideBanner();
    loginForm.hidden = true;
    forgotForm.hidden = false;
  });

  backToLoginBtn?.addEventListener("click", (e) => {
    e.preventDefault();
    hideBanner();
    forgotForm.hidden = true;
    loginForm.hidden = false;
  });

  loginForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner();
    clearFormErrors(loginForm);

    const emailEl = document.getElementById("login-email");
    const passEl = document.getElementById("login-password");
    const submitBtn = document.getElementById("login-submit");

    const email = emailEl.value.trim();
    const password = passEl.value;
    let valid = true;

    if (!isValidEmail(email)) {
      setFieldError(emailEl, "Please enter a valid email address.");
      valid = false;
    }
    if (!password || password.length < 6) {
      setFieldError(passEl, "Password must be at least 6 characters.");
      valid = false;
    }
    if (!valid) return;

    try {
      setButtonLoading(submitBtn, true, "Signing in...");
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;

      const params = new URLSearchParams(window.location.search);
      const next = params.get("next");
      const safeTarget =
        next && /^[a-zA-Z0-9_-]+\.html$/.test(next) ? next : "dashboard.html";
      window.location.replace(safeTarget);
    } catch (err) {
      showBanner(formatError(err, "Failed to sign in."), "error");
      setButtonLoading(submitBtn, false);
    }
  });

  forgotForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    hideBanner();
    clearFormErrors(forgotForm);

    const emailEl = document.getElementById("forgot-email");
    const submitBtn = document.getElementById("forgot-submit");
    const email = emailEl.value.trim();

    if (!isValidEmail(email)) {
      setFieldError(emailEl, "Please enter a valid email address.");
      return;
    }

    try {
      setButtonLoading(submitBtn, true, "Sending link...");
      const redirectTo = `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, "profile.html")}`;
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo,
      });
      if (error) throw error;
      showBanner(
        "Password reset instructions have been sent to your email address.",
        "success"
      );
    } catch (err) {
      showBanner(formatError(err, "Could not send reset email."), "error");
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}

// ==========================================================================
// Sign Up Page Controller
// ==========================================================================
export async function initSignupPage() {
  initTheme();
  if (await redirectIfAuthenticated()) return;

  const signupForm = document.getElementById("signup-form");
  const banner = document.getElementById("auth-banner");

  const showBanner = (msg, type = "error") => {
    if (!banner) return;
    banner.textContent = msg;
    banner.className = `alert-banner visible ${type}`;
  };

  signupForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (banner) banner.className = "alert-banner";
    clearFormErrors(signupForm);

    const nameEl = document.getElementById("signup-name");
    const emailEl = document.getElementById("signup-email");
    const passEl = document.getElementById("signup-password");
    const confirmEl = document.getElementById("signup-confirm");
    const submitBtn = document.getElementById("signup-submit");

    const fullName = nameEl.value.trim();
    const email = emailEl.value.trim();
    const password = passEl.value;
    const confirm = confirmEl.value;
    let valid = true;

    if (fullName.length < 2) {
      setFieldError(nameEl, "Please enter your full name.");
      valid = false;
    }
    if (!isValidEmail(email)) {
      setFieldError(emailEl, "Please enter a valid email address.");
      valid = false;
    }
    if (password.length < 6) {
      setFieldError(passEl, "Password must be at least 6 characters.");
      valid = false;
    }
    if (password !== confirm) {
      setFieldError(confirmEl, "Passwords do not match.");
      valid = false;
    }
    if (!valid) return;

    try {
      setButtonLoading(submitBtn, true, "Creating account...");
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { full_name: fullName },
        },
      });
      if (error) throw error;

      if (data.session) {
        await ensureProfile(data.user);
        window.location.replace("dashboard.html");
      } else {
        showBanner(
          "Account created! Check your email to verify your address, or disable 'Confirm email' in Supabase Auth settings for instant sign-in.",
          "success"
        );
        signupForm.reset();
        setButtonLoading(submitBtn, false);
      }
    } catch (err) {
      showBanner(formatError(err, "Unable to create account."), "error");
      setButtonLoading(submitBtn, false);
    }
  });
}

// ==========================================================================
// Profile Page Controller
// ==========================================================================
export async function initProfilePage() {
  const auth = await requireAuth();
  if (!auth) return;

  initAppShell({
    activeNav: "profile",
    user: auth.user,
    profile: auth.profile,
    onLogout: signOut,
  });

  const profileForm = document.getElementById("profile-form");
  const passwordForm = document.getElementById("password-form");
  const nameInput = document.getElementById("profile-name");
  const emailInput = document.getElementById("profile-email");
  const phoneInput = document.getElementById("profile-phone");
  const roleInput = document.getElementById("profile-role");
  const orgInput = document.getElementById("profile-org");

  const metaEmail = document.getElementById("meta-email");
  const metaJoined = document.getElementById("meta-joined");
  const metaRole = document.getElementById("meta-role");

  const populate = (p) => {
    nameInput.value = p?.full_name || "";
    emailInput.value = p?.email || auth.user.email || "";
    phoneInput.value = p?.phone || "";
    roleInput.value = p?.role || "Loan Officer";
    orgInput.value = p?.organization || "FinCore Capital";

    if (metaEmail) metaEmail.textContent = auth.user.email || "—";
    if (metaJoined) metaJoined.textContent = formatDate(auth.user.created_at);
    if (metaRole) metaRole.textContent = p?.role || "Loan Officer";
  };

  populate(auth.profile);

  profileForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearFormErrors(profileForm);

    const fullName = nameInput.value.trim();
    const phone = phoneInput.value.trim();
    const role = roleInput.value.trim();
    const organization = orgInput.value.trim();

    if (fullName.length < 2) {
      setFieldError(nameInput, "Full name is required (at least 2 characters).");
      return;
    }

    const submitBtn = document.getElementById("profile-save-btn");
    try {
      setButtonLoading(submitBtn, true, "Updating...");
      const { data, error } = await supabase
        .from("profiles")
        .upsert(
          {
            id: auth.user.id,
            full_name: fullName,
            email: auth.user.email || "",
            phone,
            role: role || "Loan Officer",
            organization: organization || "FinCore Capital",
          },
          { onConflict: "id" }
        )
        .select("*")
        .single();

      if (error) throw error;

      const { error: metadataError } = await supabase.auth.updateUser({
        data: { full_name: fullName },
      });
      if (metadataError) throw metadataError;
      populate(data);

      const topbarName = document.getElementById("topbar-user-name");
      const topbarAvatar = document.getElementById("topbar-user-avatar");
      if (topbarName) topbarName.textContent = fullName;
      if (topbarAvatar) {
        topbarAvatar.textContent = fullName
          .split(/\s+/)
          .slice(0, 2)
          .map((s) => s[0]?.toUpperCase() || "")
          .join("");
      }

      showToast("Profile updated successfully.", "success");
    } catch (err) {
      showToast(formatError(err, "Failed to update profile."), "error");
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });

  passwordForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    clearFormErrors(passwordForm);

    const newPassEl = document.getElementById("new-password");
    const confirmPassEl = document.getElementById("confirm-new-password");
    const submitBtn = document.getElementById("password-save-btn");

    const pass = newPassEl.value;
    const confirm = confirmPassEl.value;
    let valid = true;

    if (pass.length < 6) {
      setFieldError(newPassEl, "New password must be at least 6 characters.");
      valid = false;
    }
    if (pass !== confirm) {
      setFieldError(confirmPassEl, "Passwords do not match.");
      valid = false;
    }
    if (!valid) return;

    try {
      setButtonLoading(submitBtn, true, "Updating...");
      const { error } = await supabase.auth.updateUser({ password: pass });
      if (error) throw error;
      passwordForm.reset();
      showToast("Password updated successfully.", "success");
    } catch (err) {
      showToast(formatError(err, "Failed to update password."), "error");
    } finally {
      setButtonLoading(submitBtn, false);
    }
  });
}
