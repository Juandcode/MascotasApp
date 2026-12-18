import { GraphQLResolveInfo, GraphQLScalarType, GraphQLScalarTypeConfig } from 'graphql';
import { PetLost as PetLostModel, User as UserModel } from '../server/db/models.ts';
import { MyContext } from '../server/context.ts';
export type Maybe<T> = T | null;
export type InputMaybe<T> = Maybe<T>;
export type Omit<T, K extends keyof T> = Pick<T, Exclude<keyof T, K>>;
export type RequireFields<T, K extends keyof T> = Omit<T, K> & { [P in K]-?: NonNullable<T[P]> };
/** All built-in and custom scalars, mapped to their actual values */
export type Scalars = {
  ID: { input: string; output: string; }
  String: { input: string; output: string; }
  Boolean: { input: boolean; output: boolean; }
  Int: { input: number; output: number; }
  Float: { input: number; output: number; }
  DateTime: { input: Date; output: Date; }
};

export type CreateLostPetInput = {
  color?: InputMaybe<Scalars['String']['input']>;
  contact?: InputMaybe<Scalars['String']['input']>;
  description: Scalars['String']['input'];
  latitude: Scalars['Float']['input'];
  longitude: Scalars['Float']['input'];
  name: Scalars['String']['input'];
  race?: InputMaybe<Scalars['String']['input']>;
  status: PetStatus;
};

export type CreatePhotoLostPetInput = {
  key: Scalars['String']['input'];
  petId: Scalars['String']['input'];
  url: Scalars['String']['input'];
};

export type Mutation = {
  __typename?: 'Mutation';
  createLostPet: PetLost;
  createPhotoLostPet?: Maybe<PhotoPetLost>;
  createUser: User;
};


export type MutationCreateLostPetArgs = {
  input: CreateLostPetInput;
};


export type MutationCreatePhotoLostPetArgs = {
  input: CreatePhotoLostPetInput;
};

export type PetLost = {
  __typename?: 'PetLost';
  analysis?: Maybe<PetLostAnalysis>;
  color?: Maybe<Scalars['String']['output']>;
  contact?: Maybe<Scalars['String']['output']>;
  createdAt: Scalars['DateTime']['output'];
  description: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  latitude: Scalars['Float']['output'];
  longitude: Scalars['Float']['output'];
  name: Scalars['String']['output'];
  photos?: Maybe<Array<PhotoPetLost>>;
  race?: Maybe<Scalars['String']['output']>;
  state: Scalars['String']['output'];
  statusCreation: PetLostCreationStatus;
  user: User;
  userId: Scalars['String']['output'];
};

export type PetLostAnalysis = {
  __typename?: 'PetLostAnalysis';
  color?: Maybe<Scalars['String']['output']>;
  id: Scalars['ID']['output'];
  race1?: Maybe<Scalars['String']['output']>;
  race2?: Maybe<Scalars['String']['output']>;
  race3?: Maybe<Scalars['String']['output']>;
};

export enum PetLostCreationStatus {
  Finish = 'FINISH',
  PendingCreation = 'PENDING_CREATION'
}

export enum PetStatus {
  Found = 'FOUND',
  Lost = 'LOST'
}

export type PhotoPetLost = {
  __typename?: 'PhotoPetLost';
  id: Scalars['ID']['output'];
  key: Scalars['String']['output'];
  petId: Scalars['String']['output'];
  petLost: PetLost;
  url: Scalars['String']['output'];
};

export type Query = {
  __typename?: 'Query';
  pet?: Maybe<PetLost>;
  pets: Array<PetLost>;
  petsByUser: Array<PetLost>;
  user?: Maybe<User>;
  users: Array<User>;
};


export type QueryPetArgs = {
  id: Scalars['ID']['input'];
};


export type QueryUserArgs = {
  id: Scalars['ID']['input'];
};

export type User = {
  __typename?: 'User';
  email: Scalars['String']['output'];
  id: Scalars['ID']['output'];
  lastName: Scalars['String']['output'];
  name: Scalars['String']['output'];
  pets: Array<PetLost>;
};

export type WithIndex<TObject> = TObject & Record<string, any>;
export type ResolversObject<TObject> = WithIndex<TObject>;

export type ResolverTypeWrapper<T> = Promise<T> | T;


export type ResolverWithResolve<TResult, TParent, TContext, TArgs> = {
  resolve: ResolverFn<TResult, TParent, TContext, TArgs>;
};
export type Resolver<TResult, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> = ResolverFn<TResult, TParent, TContext, TArgs> | ResolverWithResolve<TResult, TParent, TContext, TArgs>;

export type ResolverFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => Promise<TResult> | TResult;

export type SubscriptionSubscribeFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => AsyncIterable<TResult> | Promise<AsyncIterable<TResult>>;

export type SubscriptionResolveFn<TResult, TParent, TContext, TArgs> = (
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => TResult | Promise<TResult>;

export interface SubscriptionSubscriberObject<TResult, TKey extends string, TParent, TContext, TArgs> {
  subscribe: SubscriptionSubscribeFn<{ [key in TKey]: TResult }, TParent, TContext, TArgs>;
  resolve?: SubscriptionResolveFn<TResult, { [key in TKey]: TResult }, TContext, TArgs>;
}

export interface SubscriptionResolverObject<TResult, TParent, TContext, TArgs> {
  subscribe: SubscriptionSubscribeFn<any, TParent, TContext, TArgs>;
  resolve: SubscriptionResolveFn<TResult, any, TContext, TArgs>;
}

export type SubscriptionObject<TResult, TKey extends string, TParent, TContext, TArgs> =
  | SubscriptionSubscriberObject<TResult, TKey, TParent, TContext, TArgs>
  | SubscriptionResolverObject<TResult, TParent, TContext, TArgs>;

export type SubscriptionResolver<TResult, TKey extends string, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> =
  | ((...args: any[]) => SubscriptionObject<TResult, TKey, TParent, TContext, TArgs>)
  | SubscriptionObject<TResult, TKey, TParent, TContext, TArgs>;

export type TypeResolveFn<TTypes, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>> = (
  parent: TParent,
  context: TContext,
  info: GraphQLResolveInfo
) => Maybe<TTypes> | Promise<Maybe<TTypes>>;

export type IsTypeOfResolverFn<T = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>> = (obj: T, context: TContext, info: GraphQLResolveInfo) => boolean | Promise<boolean>;

export type NextResolverFn<T> = () => Promise<T>;

export type DirectiveResolverFn<TResult = Record<PropertyKey, never>, TParent = Record<PropertyKey, never>, TContext = Record<PropertyKey, never>, TArgs = Record<PropertyKey, never>> = (
  next: NextResolverFn<TResult>,
  parent: TParent,
  args: TArgs,
  context: TContext,
  info: GraphQLResolveInfo
) => TResult | Promise<TResult>;





/** Mapping between all available schema types and the resolvers types */
export type ResolversTypes = ResolversObject<{
  Boolean: ResolverTypeWrapper<Scalars['Boolean']['output']>;
  CreateLostPetInput: CreateLostPetInput;
  CreatePhotoLostPetInput: CreatePhotoLostPetInput;
  DateTime: ResolverTypeWrapper<Scalars['DateTime']['output']>;
  Float: ResolverTypeWrapper<Scalars['Float']['output']>;
  ID: ResolverTypeWrapper<Scalars['ID']['output']>;
  Mutation: ResolverTypeWrapper<Record<PropertyKey, never>>;
  PetLost: ResolverTypeWrapper<PetLostModel>;
  PetLostAnalysis: ResolverTypeWrapper<PetLostAnalysis>;
  PetLostCreationStatus: PetLostCreationStatus;
  PetStatus: PetStatus;
  PhotoPetLost: ResolverTypeWrapper<Omit<PhotoPetLost, 'petLost'> & { petLost: ResolversTypes['PetLost'] }>;
  Query: ResolverTypeWrapper<Record<PropertyKey, never>>;
  String: ResolverTypeWrapper<Scalars['String']['output']>;
  User: ResolverTypeWrapper<UserModel>;
}>;

/** Mapping between all available schema types and the resolvers parents */
export type ResolversParentTypes = ResolversObject<{
  Boolean: Scalars['Boolean']['output'];
  CreateLostPetInput: CreateLostPetInput;
  CreatePhotoLostPetInput: CreatePhotoLostPetInput;
  DateTime: Scalars['DateTime']['output'];
  Float: Scalars['Float']['output'];
  ID: Scalars['ID']['output'];
  Mutation: Record<PropertyKey, never>;
  PetLost: PetLostModel;
  PetLostAnalysis: PetLostAnalysis;
  PhotoPetLost: Omit<PhotoPetLost, 'petLost'> & { petLost: ResolversParentTypes['PetLost'] };
  Query: Record<PropertyKey, never>;
  String: Scalars['String']['output'];
  User: UserModel;
}>;

export interface DateTimeScalarConfig extends GraphQLScalarTypeConfig<ResolversTypes['DateTime'], any> {
  name: 'DateTime';
}

export type MutationResolvers<ContextType = MyContext, ParentType extends ResolversParentTypes['Mutation'] = ResolversParentTypes['Mutation']> = ResolversObject<{
  createLostPet?: Resolver<ResolversTypes['PetLost'], ParentType, ContextType, RequireFields<MutationCreateLostPetArgs, 'input'>>;
  createPhotoLostPet?: Resolver<Maybe<ResolversTypes['PhotoPetLost']>, ParentType, ContextType, RequireFields<MutationCreatePhotoLostPetArgs, 'input'>>;
  createUser?: Resolver<ResolversTypes['User'], ParentType, ContextType>;
}>;

export type PetLostResolvers<ContextType = MyContext, ParentType extends ResolversParentTypes['PetLost'] = ResolversParentTypes['PetLost']> = ResolversObject<{
  analysis?: Resolver<Maybe<ResolversTypes['PetLostAnalysis']>, ParentType, ContextType>;
  color?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  contact?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  createdAt?: Resolver<ResolversTypes['DateTime'], ParentType, ContextType>;
  description?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  latitude?: Resolver<ResolversTypes['Float'], ParentType, ContextType>;
  longitude?: Resolver<ResolversTypes['Float'], ParentType, ContextType>;
  name?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  photos?: Resolver<Maybe<Array<ResolversTypes['PhotoPetLost']>>, ParentType, ContextType>;
  race?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  state?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  statusCreation?: Resolver<ResolversTypes['PetLostCreationStatus'], ParentType, ContextType>;
  user?: Resolver<ResolversTypes['User'], ParentType, ContextType>;
  userId?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
}>;

export type PetLostAnalysisResolvers<ContextType = MyContext, ParentType extends ResolversParentTypes['PetLostAnalysis'] = ResolversParentTypes['PetLostAnalysis']> = ResolversObject<{
  color?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  race1?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  race2?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
  race3?: Resolver<Maybe<ResolversTypes['String']>, ParentType, ContextType>;
}>;

export type PhotoPetLostResolvers<ContextType = MyContext, ParentType extends ResolversParentTypes['PhotoPetLost'] = ResolversParentTypes['PhotoPetLost']> = ResolversObject<{
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  key?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  petId?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  petLost?: Resolver<ResolversTypes['PetLost'], ParentType, ContextType>;
  url?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
}>;

export type QueryResolvers<ContextType = MyContext, ParentType extends ResolversParentTypes['Query'] = ResolversParentTypes['Query']> = ResolversObject<{
  pet?: Resolver<Maybe<ResolversTypes['PetLost']>, ParentType, ContextType, RequireFields<QueryPetArgs, 'id'>>;
  pets?: Resolver<Array<ResolversTypes['PetLost']>, ParentType, ContextType>;
  petsByUser?: Resolver<Array<ResolversTypes['PetLost']>, ParentType, ContextType>;
  user?: Resolver<Maybe<ResolversTypes['User']>, ParentType, ContextType, RequireFields<QueryUserArgs, 'id'>>;
  users?: Resolver<Array<ResolversTypes['User']>, ParentType, ContextType>;
}>;

export type UserResolvers<ContextType = MyContext, ParentType extends ResolversParentTypes['User'] = ResolversParentTypes['User']> = ResolversObject<{
  email?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  id?: Resolver<ResolversTypes['ID'], ParentType, ContextType>;
  lastName?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  name?: Resolver<ResolversTypes['String'], ParentType, ContextType>;
  pets?: Resolver<Array<ResolversTypes['PetLost']>, ParentType, ContextType>;
}>;

export type Resolvers<ContextType = MyContext> = ResolversObject<{
  DateTime?: GraphQLScalarType;
  Mutation?: MutationResolvers<ContextType>;
  PetLost?: PetLostResolvers<ContextType>;
  PetLostAnalysis?: PetLostAnalysisResolvers<ContextType>;
  PhotoPetLost?: PhotoPetLostResolvers<ContextType>;
  Query?: QueryResolvers<ContextType>;
  User?: UserResolvers<ContextType>;
}>;

