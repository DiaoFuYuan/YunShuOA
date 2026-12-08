function extractApiErrorMessage(payload) {
  if (!payload) return "提交失败，请稍后重试";

  if (typeof payload === "string") {
    const text = payload.trim();
    return text || "提交失败，请稍后重试";
  }

  if (Array.isArray(payload)) {
    const messages = payload
      .map((item) => extractApiErrorMessage(item))
      .filter(Boolean);
    return messages.join("；") || "提交失败，请稍后重试";
  }

  if (typeof payload === "object") {
    if (typeof payload.message === "string" && payload.message.trim()) {
      return payload.message.trim();
    }
    if (typeof payload.msg === "string" && payload.msg.trim()) {
      return payload.msg.trim();
    }
    if (typeof payload.detail === "string" && payload.detail.trim()) {
      return payload.detail.trim();
    }
    if (Array.isArray(payload.detail)) {
      const detailMessages = payload.detail
        .map((item) => {
          if (typeof item === "string") return item.trim();
          if (!item || typeof item !== "object") return "";

          const loc = Array.isArray(item.loc)
            ? item.loc.filter((part) => part !== "body").join(".")
            : "";
          const msg = typeof item.msg === "string" ? item.msg.trim() : "";
          if (loc && msg) return `${loc}: ${msg}`;
          return msg || "";
        })
        .filter(Boolean);

      return detailMessages.join("；") || "提交失败，请稍后重试";
    }

    const nestedKeys = ["detail", "errors", "error"];
    for (let index = 0; index < nestedKeys.length; index += 1) {
      const key = nestedKeys[index];
      if (payload[key]) {
        const nestedMessage = extractApiErrorMessage(payload[key]);
        if (nestedMessage) return nestedMessage;
      }
    }
  }

  return "提交失败，请稍后重试";
}

module.exports = { extractApiErrorMessage };
