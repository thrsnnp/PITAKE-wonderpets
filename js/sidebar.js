
import { supabase } from "./supabaseClient.js";

import {
    getCurrentProfile,
    isValidProfile,
    canAccessModule
} from "./permissions.js";

const sidebarContainer = document.getElementById("sidebar-container");

async function loadSidebar() {
    if (!sidebarContainer) return;

    try {
        const profile = await getCurrentProfile();

        if (!isValidProfile(profile)) {
            await supabase.auth.signOut();
            window.location.replace("../index.html");
            return;
        }

        const response = await fetch("../components/sidebar.html");

        if (!response.ok) {
            throw new Error("Unable to load sidebar.");
        }

        sidebarContainer.innerHTML = await response.text();

        applySidebarPermissions(profile);
        setActivePage();
        setupLogout();
        loadStockHealth();

    } catch (error) {
        console.error("Sidebar loading error:", error);

        sidebarContainer.innerHTML =
            "<p>Unable to load navigation.</p>";
    }
}

function applySidebarPermissions(profile) {
    const links = sidebarContainer.querySelectorAll(
        ".nav-link[data-page]"
    );

    links.forEach(link => {
        const module = link.dataset.page;

        if (!canAccessModule(profile, module)) {
            link.remove();
        }
    });
}

// ========================================
// STOCK HEALTH
// ========================================

async function loadStockHealth() {
    const stockHealthText = document.getElementById("stockHealthText");
    const stockHealthBar = document.getElementById("stockHealthBar");

    if (!stockHealthText || !stockHealthBar) return;

    const { data: items, error } = await supabase
        .from("items")
        .select("current_stock, reserved_stock, minimum_stock")
        .eq("is_active", true);

    if (error) {
        console.error("Stock health loading error:", error);
        stockHealthText.textContent = "Unable to load stock health";
        stockHealthBar.style.width = "0%";
        return;
    }

    const readyItems = items.filter(
        item => {
            const total = Number(item.current_stock || 0);
            const reserved = Number(item.reserved_stock || 0);
            const minimum = Number(item.minimum_stock || 0);

            const available = Math.max(total - reserved, 0);

            return available > 0 && available > minimum;
        }
    ).length;

    const percentage = items.length > 0
        ? Math.round((readyItems / items.length) * 100)
        : 0;

    stockHealthText.textContent =
        `Inventory is ${percentage}% ready`;

    stockHealthBar.style.width = `${percentage}%`;
}

function setActivePage() {
    const currentPage = window.location.pathname
        .split("/")
        .pop()
        .replace(".html", "");

    document.querySelectorAll(".sidebar .nav-link").forEach(link => {
        if (link.dataset.page === currentPage) {
            link.classList.add("active");
        }
    });
}

function setupLogout() {
    const logoutBtn = document.getElementById("logoutBtn");

    if (!logoutBtn) return;

    logoutBtn.addEventListener("click", async () => {
        const confirmed = confirm("Are you sure you want to log out?");

        if (!confirmed) return;

        const { error } = await supabase.auth.signOut();

        if (error) {
            alert("Unable to log out. Please try again.");
            console.error(error);
            return;
        }

        window.location.href = "../index.html";
    });
}

loadSidebar();


/* ========================================
   PHASE 5.2 - STOCK HEALTH REFRESH
======================================== */

document.addEventListener(
    "pitake:inventory-refreshed",
    () => {
        loadStockHealth().catch(error => {
            console.warn("Stock health refresh failed:", error);
        });
    }
);
