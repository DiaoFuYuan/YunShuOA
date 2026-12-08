module.exports = function showToast({ context, selector = "#t-toast", duration = 2000, ...options }) {
  const toast = context.selectComponent(selector);
  if (toast) toast.show({ ...options, duration: duration ?? 2000 });
};
