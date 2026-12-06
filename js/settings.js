
import { supabase } from "./supabaseClient.js";

// ==========================================
// SETTINGS PAGE - USER AUTHENTICATION
// ==========================================

let currentUser = null;
let currentProfile = null;

async function loadUserSettings() {
    try {
        const {
            data: { user },
            error: authError
        } = await supabase.auth.getUser();

        if (authError || !user) {
            window.location.href = "../index.html";
            return;
        }

        currentUser = user;

        const { data: profile, error: profileError } = await supabase
            .from("users")
            .select("first_name, last_name, role, department, is_active")
            .eq("id", user.id)
            .single();

        if (profileError || !profile || !profile.is_active) {
            console.error("Unable to load user profile:", profileError);

            await supabase.auth.signOut();
            window.location.href = "../index.html";
            return;
        }

        currentProfile = profile;
        displayProfile();

    } catch (error) {
        console.error("Settings loading error:", error);
    }
}

// ==========================================
// DISPLAY PROFILE
// ==========================================

function displayProfile() {
    if (!currentProfile || !currentUser) return;

    const firstName = currentProfile.first_name || "";
    const lastName = currentProfile.last_name || "";
    const fullName = `${firstName} ${lastName}`.trim();

    const initials = (
        `${firstName.charAt(0)}${lastName.charAt(0)}`
    ).toUpperCase();

    setText("userName", fullName || "User");
    setText("userRole", currentProfile.role || "Staff");
    setText("userAvatar", initials || "U");

    setText("settingsFullName", fullName || "User");
    setText(
        "settingsDepartment",
        currentProfile.department || "No department assigned"
    );
    setText("settingsAvatar", initials || "U");

    setValue("firstName", firstName);
    setValue("lastName", lastName);

    setText("emailAddress", currentUser.email || "Not available");
    setText("department", currentProfile.department || "Not assigned");
    setText("accountRole", currentProfile.role || "Not assigned");
}

// ==========================================
// HELPER FUNCTIONS
// ==========================================

function setText(elementId, value) {
    const element = document.getElementById(elementId);

    if (element) {
        element.textContent = value;
    }
}

function setValue(elementId, value) {
    const element = document.getElementById(elementId);

    if (element) {
        element.value = value;
    }
}

// ==========================================
// EDIT PROFILE
// ==========================================

function setupProfileForm() {
    const profileForm = document.getElementById("profileForm");
    const editButton = document.getElementById("editProfileBtn");
    const cancelButton = document.getElementById("cancelProfileBtn");
    const saveButton = document.getElementById("saveProfileBtn");

    if (!profileForm || !editButton || !cancelButton || !saveButton) {
        return;
    }

    const firstNameInput = document.getElementById("firstName");
    const lastNameInput = document.getElementById("lastName");

    editButton.addEventListener("click", () => {
        firstNameInput.readOnly = false;
        lastNameInput.readOnly = false;

        editButton.classList.add("hidden");
        saveButton.classList.remove("hidden");
        cancelButton.classList.remove("hidden");

        clearProfileMessage();
        firstNameInput.focus();
    });

    cancelButton.addEventListener("click", () => {
        displayProfile();
        setProfileEditMode(false);
        clearProfileMessage();
    });

    profileForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const firstName = firstNameInput.value.trim();
        const lastName = lastNameInput.value.trim();

        if (!firstName || !lastName) {
            showProfileMessage(
                "First name and last name are required.",
                "error"
            );
            return;
        }

        saveButton.disabled = true;
        saveButton.textContent = "Saving...";

        try {
            const { data, error } = await supabase
                .from("users")
                .update({
                    first_name: firstName,
                    last_name: lastName
                })
                .eq("id", currentUser.id)
                .select("first_name, last_name, role, department, is_active")
                .single();

            if (error) throw error;

            currentProfile = data;

            displayProfile();
            setProfileEditMode(false);

            showProfileMessage(
                "Your profile has been updated successfully.",
                "success"
            );

        } catch (error) {
            console.error("Profile update error:", error);

            showProfileMessage(
                error.message || "Unable to update your profile.",
                "error"
            );

        } finally {
            saveButton.disabled = false;
            saveButton.textContent = "Save Changes";
        }
    });
}

function setProfileEditMode(editing) {
    document.getElementById("firstName").readOnly = !editing;
    document.getElementById("lastName").readOnly = !editing;

    document.getElementById("editProfileBtn").classList.toggle(
        "hidden",
        editing
    );

    document.getElementById("saveProfileBtn").classList.toggle(
        "hidden",
        !editing
    );

    document.getElementById("cancelProfileBtn").classList.toggle(
        "hidden",
        !editing
    );
}

// ==========================================
// PROFILE MESSAGE
// ==========================================

function showProfileMessage(message, type) {
    const messageElement = document.getElementById("profileMessage");

    if (!messageElement) return;

    messageElement.textContent = message;
    messageElement.className = `settings-message ${type}`;
}

function clearProfileMessage() {
    const messageElement = document.getElementById("profileMessage");

    if (!messageElement) return;

    messageElement.textContent = "";
    messageElement.className = "settings-message hidden";
}

// ==========================================
// CHANGE PASSWORD
// ==========================================


function setupPasswordForm() {
    const passwordForm = document.getElementById("passwordForm");

    if (!passwordForm) return;

    passwordForm.addEventListener("submit", async (event) => {
        event.preventDefault();

        const newPasswordInput = document.getElementById("newPassword");
        const confirmPasswordInput = document.getElementById("confirmPassword");
        const changePasswordBtn = document.getElementById("changePasswordBtn");

        const newPassword = newPasswordInput.value;
        const confirmPassword = confirmPasswordInput.value;

        // Clear previous message
        showPasswordMessage("", "hidden");

        if (newPassword.length < 8) {
            showPasswordMessage(
                "Your password must contain at least 8 characters.",
                "error"
            );
            return;
        }

        if (newPassword !== confirmPassword) {
            showPasswordMessage(
                "The passwords do not match. Please try again.",
                "error"
            );
            confirmPasswordInput.focus();
            return;
        }

        changePasswordBtn.disabled = true;
        changePasswordBtn.textContent = "Updating...";

        try {
            const { error } = await supabase.auth.updateUser({
                password: newPassword
            });

            if (error) throw error;

            passwordForm.reset();

            showPasswordMessage(
                "Your password has been updated successfully.",
                "success"
            );

        } catch (error) {
            console.error("Password update error:", error);

            showPasswordMessage(
                error.message || "Unable to update your password. Please try again.",
                "error"
            );

        } finally {
            changePasswordBtn.disabled = false;
            changePasswordBtn.textContent = "Update Password";
        }
    });
}

// ==========================================
// PASSWORD MESSAGE
// ==========================================

function showPasswordMessage(message, type) {
    const messageElement = document.getElementById("passwordMessage");

    if (!messageElement) return;

    if (type === "hidden") {
        messageElement.textContent = "";
        messageElement.className = "settings-message hidden";
        return;
    }

    messageElement.textContent = message;
    messageElement.className = `settings-message ${type}`;
}

// ==========================================
// INITIALIZE SETTINGS PAGE
// ==========================================

loadUserSettings();
setupProfileForm();
setupPasswordForm();
