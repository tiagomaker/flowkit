import { $data, $form, action, defineFlow, screen, ui } from "wa-flowkit";

/**
 * A two-screen Net Promoter Score survey. It needs no endpoint: every answer travels
 * to your webhook in the `nfm_reply` message when the user taps "Send feedback".
 */

const scores = Array.from({ length: 11 }, (_, i) => {
  const score = 10 - i;
  const hint = score === 10 ? "Extremely likely" : score === 0 ? "Not at all likely" : undefined;
  return { id: String(score), title: String(score), ...(hint ? { description: hint } : {}) };
});

const rate = screen("RATE", {
  title: "Quick question",
  children: [
    ui.heading("How likely are you to recommend us to a friend?"),
    ui.body("It takes ten seconds and helps us improve."),
    ui.form("rating", [
      ui.radioButtons("score", { label: "Your score", dataSource: scores, required: true }),
      ui.footer("Continue", action.navigate("DETAILS", { score: $form.score })),
    ]),
  ],
});

const details = screen("DETAILS", {
  title: "Tell us more",
  terminal: true,
  data: { score: "9" },
  children: [
    ui.heading("What shaped your score?"),
    ui.form("feedback", [
      ui.checkboxGroup("topics", {
        label: "Pick any that apply",
        dataSource: [
          { id: "quality", title: "Product quality" },
          { id: "price", title: "Price" },
          { id: "support", title: "Customer support" },
          { id: "delivery", title: "Delivery time" },
          { id: "ease", title: "Ease of use" },
        ],
      }),
      ui.textArea("comment", {
        label: "Anything else?",
        required: false,
        maxLength: 600,
        helperText: "Optional",
      }),
      ui.optIn("follow_up", { label: "You can contact me about my answer" }),
      ui.footer(
        "Send feedback",
        action.complete({
          score: $data.score,
          topics: $form.topics,
          comment: $form.comment,
          follow_up: $form.follow_up,
        }),
      ),
    ]),
  ],
});

export default defineFlow({
  name: "nps-survey",
  categories: ["SURVEY"],
  screens: [rate, details],
});
