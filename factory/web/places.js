// The repositories that a field suggests while the operator writes in it. They can write any other one.

/** Has `input` suggest the `places`. Returns the list to put beside it. */
export function offerPlaces(input, places, el) {
  const list = el("datalist", places.map((name) => {
    const option = el("option", "");
    option.value = name;
    return option;
  }));
  list.id = `${input.id}-list`;
  input.setAttribute("list", list.id);
  input.placeholder = "A name, an address on GitHub or the key of an issue";
  return list;
}
