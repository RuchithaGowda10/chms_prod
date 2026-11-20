/** A city dropdown for the chosen state. "Other city…" opens a text box for towns that are not in the list. */
import { citiesFor } from "../../utils/indiaCities";
import { SelectOrOther } from "./SelectOrOther";

export function CitySelect({ state, ...rest }) {
  return (
    <SelectOrOther {...rest} options={citiesFor(state)} otherLabel="Other city…" otherPlaceholder="Type the city"
      placeholder={state ? "Select city" : "Select state first, or pick a city"} />
  );
}
