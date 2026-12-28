type Access = { user_creation_mode?: string; can_create_form?: boolean; can_create_plan?: boolean };
export const canCreateForm = (a?: Access | null) =>
  a?.can_create_form ?? ["FREE_FORM", "FORM_ONLY", "BOTH"].includes(a?.user_creation_mode || "");
export const canCreatePlan = (a?: Access | null) =>
  a?.can_create_plan ?? ["PLAN_ONLY", "BOTH"].includes(a?.user_creation_mode || "");
