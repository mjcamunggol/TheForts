// Marks a required form field. The asterisk is decorative; inputs carry `required` or are checked on submit.
export default function Req() {
  return <span aria-hidden="true" className="text-rose-600 font-extrabold"> *</span>;
}
