
import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  JoinTable,
  ManyToMany,
  OneToMany,
  OneToOne,
} from 'typeorm';
import type { Relation } from 'typeorm';
import { Role } from '../roles/role.entity.js';
import { SellerProfile } from '../sellers/seller-profile.entity.js';
import { AuthSession } from '../auth/sessions/auth-session.entity.js';

@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index({ unique: true })
  @Column({ type: 'varchar', length: 20 })
  phone: string;

  @Column({ type: 'varchar', length: 255, nullable: true })
  email: string | null;

  @Column({ type: 'varchar', length: 150, nullable: true })
  fullName: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true, select: false })
  passwordHash: string | null;

  @Column({
    type: 'varchar',
    length: 64,
    nullable: true,
    select: false,
  })
  passwordSetupTokenHash: string | null;

  @Column({
    type: 'timestamp',
    nullable: true,
    select: false,
  })
  passwordSetupExpiresAt: Date | null;

  @Column({ type: 'boolean', default: true })
  isActive: boolean;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;

  @ManyToMany(() => Role, (role) => role.users)
  @JoinTable({
    name: 'user_roles',
    joinColumn: { name: 'user_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'role_id', referencedColumnName: 'id' },
  })
  roles: Role[];

  @OneToOne(() => SellerProfile, (sellerProfile) => sellerProfile.user)
  sellerProfile: Relation<SellerProfile> | null;

  @OneToMany(() => AuthSession, (session) => session.user)
  authSessions: Relation<AuthSession[]>;
}
