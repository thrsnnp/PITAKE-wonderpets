
import { supabase } from "./supabaseClient.js";

export const ROLES = Object.freeze({
    ADMIN: "Admin",
    STAFF: "Department Staff",
    MANAGER: "Head Manager"
});

export const DEPARTMENTS = Object.freeze({
    FINANCIAL: "Financial",
    OPERATIONAL: "Operational",
    MARKETING: "Marketing"
});

// Get the currently authenticated user's profile
export async function getCurrentProfile() {
    const { data: { user }, error } =
        await supabase.auth.getUser();

    if (error || !user) return null;

    const { data: profile, error: profileError } =
        await supabase
            .from("users")
            .select(`
                id,
                first_name,
                last_name,
                email,
                role,
                department,
                is_active
            `)
            .eq("id", user.id)
            .single();

    if (profileError || !profile) {
        return null;
    }

    return profile;
}

// Validate the account
export function isValidProfile(profile) {
    if (!profile || profile.is_active !== true) {
        return false;
    }

    if (profile.role === ROLES.ADMIN) {
        return profile.department === null;
    }

    return (
        [ROLES.STAFF, ROLES.MANAGER].includes(profile.role) &&
        Object.values(DEPARTMENTS).includes(profile.department)
    );
}

// Check module access
export function canAccessModule(profile, module) {
    if (!isValidProfile(profile)) return false;

    switch (module) {
        case "dashboard":
        case "requisitions":
        case "inventory":
        case "delivery":
        case "settings":
            return true;

        case "purchasing":
            return (
                profile.role === ROLES.ADMIN ||
                profile.role === ROLES.MANAGER ||
                profile.department === DEPARTMENTS.FINANCIAL
            );

        case "users":
            return profile.role === ROLES.ADMIN;

        default:
            return false;
    }
}

// Check specific action permissions
export function hasPermission(profile, permission) {
    if (!isValidProfile(profile)) return false;

    const isAdmin = profile.role === ROLES.ADMIN;
    const isStaff = profile.role === ROLES.STAFF;
    const isManager = profile.role === ROLES.MANAGER;

    const isFinancial =
        profile.department === DEPARTMENTS.FINANCIAL;

    switch (permission) {
        case "dashboard.view":
        case "inventory.view":
        case "requisition.view":
        case "delivery.view":
            return true;

        case "requisition.create":
        case "requisition.edit":
        case "requisition.submit":
        case "requisition.cancel":
            return isAdmin || isStaff;

        case "requisition.approve":
        case "requisition.reject":
        case "requisition.revise":
            return isAdmin || isManager;

        case "inventory.create":
        case "inventory.edit":
        case "inventory.adjust":
        case "inventory.activate":
        case "inventory.deactivate":
        case "inventory.delete":
            return isAdmin;

        // Independent Inventory Restocking
        case "inventory.restock.view":
        case "inventory.restock.create":
        case "inventory.restock.cancel":
        case "purchasing.restock.view":
        case "purchasing.restock.create":
            return isAdmin ||
                (isFinancial && (isStaff || isManager));

        case "purchasing.view":
            return canAccessModule(profile, "purchasing");

        case "purchasing.approve":
        case "purchasing.reject":
            return isAdmin || (isFinancial && isManager);

        case "purchasing.create":
        case "purchasing.edit":
        case "purchasing.order":
        case "purchasing.cancel":
        case "supplier.manage":
            return isAdmin ||
                (isFinancial && (isStaff || isManager));

        case "delivery.manage":
            return isAdmin;

        case "users.view":
        case "users.create":
        case "users.edit":
        case "users.activate":
        case "users.deactivate":
            return isAdmin;

        default:
            return false;
    }
}

// Check department access
export function canAccessDepartment(profile, department) {
    if (!isValidProfile(profile)) return false;

    return (
        profile.role === ROLES.ADMIN ||
        profile.department === department
    );
}

// Protect pages from unauthorized access
export async function protectPage(module) {
    const profile = await getCurrentProfile();

    if (!isValidProfile(profile)) {
        await supabase.auth.signOut();
        window.location.replace("../index.html");
        return null;
    }

    if (!canAccessModule(profile, module)) {
        window.location.replace("../pages/dashboard.html");
        return null;
    }

    return profile;
}

// Apply permissions to HTML elements
export function applyPermissions(profile, root = document) {
    root.querySelectorAll("[data-permission]").forEach(element => {
        const permission = element.dataset.permission;

        if (!hasPermission(profile, permission)) {
            element.style.setProperty("display", "none", "important");
        }
    });
}
