import { IsString, Matches } from 'class-validator';

export class AssignRoleDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,63}$/, {
    message: 'Rol kaliti noto‘g‘ri',
  })
  roleKey: string;
}
