import { TRAVIAN_CULTURE_POINTS_BY_SPEED } from '@pillage-first/game-assets/utils/culture-points';
import { useDeveloperSettings } from 'app/(game)/(village-slug)/hooks/use-developer-settings';
import { useServer } from 'app/(game)/(village-slug)/hooks/use-server';

// Local testing (fork): with the "Travian CP for village 2" switch on, village 2
// needs the Travian CP for the server speed (500 at 3x).
export const useSecondVillageRequirement = (): number | undefined => {
  const { server } = useServer();
  const { developerSettings } = useDeveloperSettings();

  if (!developerSettings.isTravianVillageCulturePointsEnabled) {
    return undefined;
  }

  return TRAVIAN_CULTURE_POINTS_BY_SPEED[server.configuration.speed]
    .secondVillage;
};
