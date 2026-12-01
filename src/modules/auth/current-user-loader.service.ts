import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../users/user.entity.js';

@Injectable()
export class CurrentUserLoader {
  constructor(
    @InjectRepository(User)
    private readonly usersRepository: Repository<User>,
  ) {}

  loadActiveUser(userId: string): Promise<User | null> {
    return this.usersRepository.findOne({
      where: { id: userId, isActive: true },
    });
  }
}
