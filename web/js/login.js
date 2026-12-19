import { GitHub } from "./github.js";
import { getToken, saveToken } from "./session.js";

const form = document.getElementById("login-form");
const tokenField = document.getElementById("github-pat");
const remember = document.getElementById("remember");
const button = document.getElementById("validate_button");
const feedback = document.getElementById("login-error-feedback");

function showError(message) {
    feedback.textContent = message;
    feedback.style.visibility = "visible";
}

const reason = new URLSearchParams(location.search).get("reason");
if (reason === "expired") {
    showError("Token seems to be expired, please provide a new one");
} else if (getToken()) {
    location.replace("app.html");
}

form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const token = tokenField.value.trim();
    button.disabled = true;
    try {
        await new GitHub(token).getUser();
        saveToken(token, remember.checked);
        location.replace("app.html");
    } catch (error) {
        showError(error.status === 401 || error.status === 403
            ? "Token seems to be invalid or doesn't have the correct scope"
            : `Could not sign in: ${error.message}`);
        button.disabled = false;
    }
});
